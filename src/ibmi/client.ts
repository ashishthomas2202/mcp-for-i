import { NodeSSH } from "node-ssh";
import { boundQzdfmdb2Sql, boundedQzdfmdb2Result, parseQzdfmdb2Result, qzdfmdb2HasResult } from "./qzdfmdb2.js";
import fs from "fs/promises";
import path from "path";
import { Tools } from "./Tools.js";
import { IBMiContent } from "./IBMiContent.js";
import { CommandData, CommandResult, ConnectionConfig, ConnectionData } from "./types.js";
import { checkHostKey } from "./knownHosts.js";
import {
  DEFAULT_MAPEPIRE_PORT,
  PersistentSqlJob,
  SqlJobFactory,
  SqlJobOpenRequest,
  SqlRows,
  BoundedSqlResult,
  isQualifiedJobName,
  normalizeMapepireMode,
  SqlJobSettings,
  SqlTraceLevel,
  sqlJobJdbc
} from "./sqlJob.js";
import {
  ResolvedLibraryList,
  desiredLibraryList,
  existingLibrariesSql,
  invalidNamesWarning,
  libraryListCommand,
  libraryNamesFromRows,
  qshLibraryListPrefix,
  referencedLibraries,
  resolveAgainstExisting
} from "./libraryList.js";

const LOCALE = "LC_ALL=EN_US.UTF-8";

export class IBMiClient {
  client?: NodeSSH;
  content: IBMiContent;
  remoteFeatures: Record<string, string | undefined> = {};
  defaultUserLibraries: string[] = [];

  currentHost = "";
  currentPort = 22;
  currentUser = "";
  currentConnectionName = "";

  /** Long-lived SQL job (Mapepire) shared by SQL and CL calls; see sqlJob.ts. */
  readonly sqlJob: PersistentSqlJob;

  private config: ConnectionConfig;
  private connection?: ConnectionData;
  /**
   * The configured library list checked for QZDFMDB2 and qsh jobs, which start
   * fresh on every call; re-checked when the setting changes.
   */
  private fallbackLibraryList?: { signature: string; resolved: ResolvedLibraryList };

  /** SQL jobs opened beside the connection's own, each with settings of its own (ibmi.sql.jobs.open). */
  private readonly extraJobs = new Map<string, { job: PersistentSqlJob; settings: SqlJobSettings }>();
  private readonly sqlJobFactory?: SqlJobFactory;

  constructor(config: ConnectionConfig, options: { sqlJobFactory?: SqlJobFactory } = {}) {
    this.config = config;
    this.sqlJobFactory = options.sqlJobFactory;
    this.content = new IBMiContent(this);
    this.sqlJob = new PersistentSqlJob({
      getConfig: () => this.config,
      getOpenRequest: () => this.sqlJobOpenRequest(),
      factory: options.sqlJobFactory,
      cancelStatement: jobName => this.cancelSqlInJob(jobName),
      fallbackLibraryListWarning: () => this.fallbackLibraryList?.resolved.warning
    });
  }

  getConfig() {
    return this.config;
  }

  setConfig(config: ConnectionConfig) {
    this.config = config;
  }

  getTempRemote(prefix = "mcpfori") {
    const tempDir = this.config.tempDir || "/tmp";
    const name = `${prefix}_${Tools.makeid(8)}`;
    return path.posix.join(tempDir, name);
  }

  upperCaseName(value: string) {
    return Tools.upperCaseName(value);
  }

  validQsysName(name: string): boolean {
    if (!name) return false;
    if (name.length > 10) return false;
    const upper = this.upperCaseName(name);
    return /^[A-Z#@$][A-Z0-9#@$._]{0,9}$/.test(upper);
  }

  async connect(connection: ConnectionData): Promise<void> {
    this.currentHost = connection.host;
    this.currentPort = connection.port;
    this.currentUser = connection.username;
    this.currentConnectionName = connection.name;

    this.client = new NodeSSH();
    // Trust on first use: the host key is recorded on the first connection and
    // must match on every later one (see docs/security.md).
    let hostKeyError: Error | undefined;
    const hostVerifier = (key: Buffer, verify: (valid: boolean) => void) => {
      checkHostKey({ host: connection.host, port: connection.port, key })
        .then(() => verify(true))
        .catch((err: Error) => {
          hostKeyError = err;
          verify(false);
        });
    };
    try {
      await this.client.connect({
        host: connection.host,
        port: connection.port,
        username: connection.username,
        password: connection.password,
        privateKey: connection.privateKeyPath ? await fs.readFile(Tools.expandHome(connection.privateKeyPath), "utf8") : undefined,
        keepaliveInterval: connection.keepaliveInterval,
        readyTimeout: connection.readyTimeout,
        hostVerifier,
        debug: connection.sshDebug ? (msg: string) => process.stderr.write(`[ssh] ${msg}\n`) : undefined
      });
    } catch (err) {
      this.client.dispose();
      this.client = undefined;
      throw hostKeyError ?? err;
    }
    this.connection = connection;

    await Promise.all([
      this.detectRemoteFeatures(),
      this.loadDefaultLibraryList()
    ]);
  }

  /** Opens an SQL job beside the connection's own. It starts on the IBM i with its first statement. */
  openSqlJob(name: string, given: SqlJobSettings): SqlJobSettings {
    if (!/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,39}$/.test(name)) throw new Error("A job name is 1 to 40 letters, digits, spaces, dots, dashes or underscores");
    if (this.extraJobs.has(name)) throw new Error(`An SQL job named ${name} is already open on this connection`);
    if (this.extraJobs.size >= 8) throw new Error("Eight SQL jobs are open on this connection already: close one first");
    const { settings, jdbc } = sqlJobJdbc(given);
    const job = new PersistentSqlJob({
      getConfig: () => this.config,
      getOpenRequest: () => {
        const request = this.sqlJobOpenRequest();
        return request ? { ...request, jdbc } : undefined;
      },
      factory: this.sqlJobFactory,
      cancelStatement: jobName => this.cancelSqlInJob(jobName),
      own: true
    });
    this.extraJobs.set(name, { job, settings });
    return settings;
  }

  /** Ends an SQL job opened with openSqlJob. What it had not committed is rolled back by the system. */
  async closeSqlJob(name: string): Promise<boolean> {
    const entry = this.extraJobs.get(name);
    if (!entry) return false;
    this.extraJobs.delete(name);
    await entry.job.close().catch(() => undefined);
    return true;
  }

  /** The SQL jobs opened beside the connection's own. */
  listSqlJobs() {
    return [...this.extraJobs].map(([name, entry]) => {
      const status = entry.job.status();
      return { name, settings: entry.settings, started: status.active === "mapepire", ...(status.jobName ? { jobName: status.jobName } : {}), running: Boolean(status.running) };
    });
  }

  /** The connection's own SQL job, or the named one opened beside it. */
  private sqlJobNamed(name?: string): PersistentSqlJob {
    if (!name) return this.sqlJob;
    const entry = this.extraJobs.get(name);
    if (!entry) throw new Error(`No SQL job named ${name} is open on this connection`);
    return entry.job;
  }

  /** Sets what the SQL server traces of a job, and answers the trace gathered so far. */
  async traceSQL(options: { level?: SqlTraceLevel; job?: string } = {}): Promise<{ data: string }> {
    const job = this.sqlJobNamed(options.job);
    if (options.level && !(await job.setTrace(options.level))) throw new Error("Tracing needs the persistent SQL job (Mapepire), which this connection does not use");
    const data = await job.traceData();
    if (data === undefined) throw new Error("Tracing needs the persistent SQL job (Mapepire), which this connection does not use");
    // A Mapepire server shared by everyone (the daemon) keeps its trace to itself: it answers this word instead.
    if (data.trim() === "<prohibited>") {
      throw new Error("The Mapepire server on this system does not give out its trace: it runs as a service shared by everyone. A trace can be read when the connection starts its own server over SSH (mapepireMode \"ssh\").");
    }
    return { data };
  }

  async disconnect(): Promise<void> {
    for (const entry of this.extraJobs.values()) await entry.job.close().catch(() => undefined);
    this.extraJobs.clear();
    // Close the SQL job first: in single mode it runs on this SSH session.
    await this.sqlJob.close().catch(() => undefined);
    this.connection = undefined;
    this.fallbackLibraryList = undefined;
    if (this.client) {
      this.client.dispose();
      this.client = undefined;
    }
  }

  static escapeForShell(command: string) {
    return command.replace(/\$/g, `\\$`);
  }

  async sendQsh(options: CommandData): Promise<CommandResult> {
    const stdin = options.command;
    return this.sendCommand({
      ...options,
      command: `${LOCALE} /QOpenSys/usr/bin/qsh`,
      stdin
    });
  }

  async sendCommand(options: CommandData): Promise<CommandResult> {
    if (!this.client) throw new Error("Not connected");
    let commands: string[] = [];

    if (options.env) {
      commands.push(...Object.entries(options.env).map(([key, value]) => {
        if (!(/^[A-Za-z_]\w*$/).test(key)) {
          throw new Error(`Invalid environment variable name: ${key}`);
        }
        return `export ${key}=${Tools.shellQuote(value || "")}`;
      }));
    }

    commands.push(options.command);
    const command = commands.join(" && ");
    const directory = options.directory || this.config.homeDirectory || ".";

    if (options.signal?.aborted) throw new Error("SQL statement cancelled");
    let channel: any;
    const cancel = () => { channel?.close(); channel?.destroy(); };
    options.signal?.addEventListener("abort", cancel, { once: true });
    let result;
    try {
      result = await this.client.execCommand(command, {
      cwd: directory,
      stdin: options.stdin,
      onStdout: options.onStdout,
      onStderr: options.onStderr,
      noTrim: options.requireCleanExit,
      onChannel: (opened) => {
        channel = opened;
        if (options.signal?.aborted) cancel();
      },
    });
    } finally {
      options.signal?.removeEventListener("abort", cancel);
    }
    if (options.signal?.aborted) throw new Error("SQL statement cancelled");
    if (options.requireCleanExit && (result.code !== 0 || result.signal !== null)) {
      throw new Error("QZDFMDB2 command exit was not clean");
    }

    if (result.code === null) result.code = 0;
    if (result.signal === "SIGABRT") result.code = 127;

    return {
      code: result.code ?? 0,
      signal: result.signal,
      stdout: result.stdout || "",
      stderr: result.stderr || "",
      command
    };
  }

  /**
   * Runs SQL. Uses the connection's persistent Mapepire job when it is
   * available (so library list changes and QTEMP carry over), otherwise a new
   * QZDFMDB2 job. Either way the connection's configured library list and
   * current library are in effect. When `signal` aborts, a statement running
   * in the persistent job is cancelled on the IBM i.
   */
  async runSQL(statements: string, options: { signal?: AbortSignal; single?: boolean; job?: string } = {}): Promise<SqlRows> {
    if (options.job) {
      const own = await this.sqlJobNamed(options.job).runSql(statements, options);
      if (!own) throw new Error(`SQL job ${options.job} could not be opened`);
      return own;
    }
    const rows = await this.sqlJob.runSql(statements, options);
    if (rows) return rows;
    // Without the persistent job the text is cut at semicolons, so a statement that holds some
    // (a routine or trigger body) cannot be run as one: say so instead of running the pieces.
    if (options.single && statements.trim().replace(/;+\s*$/, "").includes(";")) {
      throw new Error("single: true needs the persistent SQL job (Mapepire), which this connection is not using. Without it a statement that contains semicolons cannot be run as one statement.");
    }
    return this.runSqlQzdfmdb2(statements, options);
  }

  /** How the database would run a statement (Visual Explain rows). Needs the persistent SQL job. */
  async explainSQL(sql: string, options: { run?: boolean; signal?: AbortSignal; job?: string } = {}) {
    const result = await this.sqlJobNamed(options.job).explain(sql, options);
    if (!result) throw new Error("Explaining a statement needs the persistent SQL job (Mapepire), which this connection does not use");
    return result;
  }

  async querySQL(sql: string, options: { rowLimit: number; signal?: AbortSignal; job?: string }): Promise<BoundedSqlResult> {
    const result = await this.sqlJobNamed(options.job).query(sql, options);
    if (result) return result;
    if (options.job) throw new Error(`SQL job ${options.job} could not be opened`);
    const bounded = boundQzdfmdb2Sql(sql, options.rowLimit);
    const resolved = await this.resolveFallbackLibraryList();
    const statements = resolved?.command ? `@${resolved.command}\n${bounded}` : bounded;
    const output = await this.executeQzdfmdb2Batch(statements, options);
    if (options.signal?.aborted) throw new Error("SQL statement cancelled");
    return boundedQzdfmdb2Result(output, options.rowLimit);
  }

  /**
   * Runs a CL command where it affects later SQL and CL: in the persistent
   * job when there is one, otherwise with `system` in a qsh job.
   */
  async runCL(command: string, options: { signal?: AbortSignal } = {}): Promise<CommandResult> {
    try {
      const messages = await this.sqlJob.runCl(command, options);
      if (messages) {
        const stdout = messages.map(m => (m.id ? `${m.id}: ${m.text}` : m.text)).join("\n");
        return { code: 0, signal: null, stdout, stderr: "", command };
      }
    } catch (err: any) {
      return { code: 1, signal: null, stdout: "", stderr: err?.message || String(err), command };
    }
    // A new job: the qsh liblist builtin sets the configured library list,
    // which the job `system` starts inherits. Single-quoted for qsh, so
    // nothing in the command is expanded.
    const resolved = await this.resolveFallbackLibraryList();
    const prefix = resolved ? qshLibraryListPrefix(resolved, this.defaultUserLibraries) : "";
    const run = `system ${Tools.shellQuote(command)}`;
    return this.sendQsh({ command: prefix ? `${prefix}; ${run}` : run });
  }

  /**
   * Puts the configured library list in effect now (ibmi.libl.* applyToJob).
   * In the persistent job it is applied immediately; QZDFMDB2 and qsh jobs
   * start fresh, so there it is checked now and applied on every call.
   */
  async applyConfiguredLibraryList(): Promise<{ applied: "job" | "per-call"; warning?: string }> {
    const result = await this.sqlJob.reapplyLibraryList();
    if (result) return { applied: "job", ...(result.warning ? { warning: result.warning } : {}) };
    this.fallbackLibraryList = undefined;
    const resolved = await this.resolveFallbackLibraryList();
    return { applied: "per-call", ...(resolved?.warning ? { warning: resolved.warning } : {}) };
  }

  /**
   * The configured library list as it can be applied in a new job. Checked
   * once per setting value by running the CHGLIBL in a QZDFMDB2 job; when it
   * fails (CHGLIBL fails entirely when one library is missing) the libraries
   * that do not exist are left out, so a bad entry cannot fail every batch.
   */
  private async resolveFallbackLibraryList(): Promise<ResolvedLibraryList | undefined> {
    const desired = desiredLibraryList(this.config);
    const cached = this.fallbackLibraryList;
    if (cached && cached.signature === desired.signature) return cached.resolved;
    const full = libraryListCommand(desired.libraries, desired.currentLibrary);
    const invalid = invalidNamesWarning(desired);
    let resolved: ResolvedLibraryList = {
      command: full,
      libraries: desired.libraries,
      currentLibrary: desired.currentLibrary,
      ...(invalid ? { warning: invalid } : {})
    };
    if (full) {
      try {
        await this.runQzdfmdb2Batch(`@${full}`);
      } catch (firstErr: any) {
        if (!this.client) return undefined;
        const firstError = firstErr?.message || String(firstErr);
        try {
          const names = referencedLibraries(desired);
          let rows: Tools.DB2Row[];
          try {
            rows = await this.runQzdfmdb2Batch(existingLibrariesSql(names));
          } catch {
            // Older releases do not know *ALLSIMPLE.
            rows = await this.runQzdfmdb2Batch(existingLibrariesSql(names, false));
          }
          resolved = resolveAgainstExisting(desired, libraryNamesFromRows(rows));
          if (resolved.command) await this.runQzdfmdb2Batch(`@${resolved.command}`);
          if (!resolved.warning) resolved.warning = `${full} failed: ${firstError}`;
        } catch (err: any) {
          if (!this.client) return undefined;
          resolved = { libraries: [], warning: `Configured library list not applied: ${full} failed: ${firstError}` };
        }
      }
    }
    this.fallbackLibraryList = { signature: desired.signature, resolved };
    return resolved;
  }

  private sqlJobOpenRequest(): SqlJobOpenRequest | undefined {
    if (!this.client || !this.connection) return undefined;
    const port = Number(this.config.mapepirePort);
    return {
      host: this.connection.host,
      username: this.connection.username,
      password: this.connection.password,
      ssh: this.client,
      mode: normalizeMapepireMode(this.config.mapepireMode),
      port: Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_MAPEPIRE_PORT,
      serverPath: this.config.mapepireServerPath || undefined,
      javaPath: this.config.mapepireJavaPath || undefined,
      probeTimeoutMs: 4000,
      sendCommand: options => this.sendCommand(options)
    };
  }

  /** QSYS2.CANCEL_SQL runs in a separate QZDFMDB2 job, since the target job is busy. */
  private async cancelSqlInJob(jobName: string) {
    if (!isQualifiedJobName(jobName)) throw new Error(`Invalid job name: ${jobName}`);
    await this.runQzdfmdb2Batch(`CALL QSYS2.CANCEL_SQL('${jobName.toUpperCase()}')`);
  }

  /**
   * Runs SQL in a new QZDFMDB2 job. The configured library list is set first,
   * in the same job, by a leading CHGLIBL (libraries that do not exist are
   * left out so it cannot fail the batch).
   */
  async runSqlQzdfmdb2(statements: string, options: { signal?: AbortSignal } = {}): Promise<Tools.DB2Row[]> {
    if (!Tools.fixSQL(statements, true).trim()) return [];
    const resolved = await this.resolveFallbackLibraryList();
    const command = resolved?.command;
    return this.runQzdfmdb2Batch(command ? `@${command}\n${statements}` : statements, options);
  }

  /** Runs SQL in a new QZDFMDB2 job as it is (no library list). */
  private async runQzdfmdb2Batch(statements: string, options: { signal?: AbortSignal } = {}): Promise<Tools.DB2Row[]> {
    const output = await this.executeQzdfmdb2Batch(statements, options);
    if (options.signal?.aborted) throw new Error("SQL statement cancelled");
    return parseQzdfmdb2Result(output, qzdfmdb2HasResult(statements)).rows;
  }

  private async executeQzdfmdb2Batch(statements: string, options: { signal?: AbortSignal } = {}): Promise<CommandResult> {
    const input = Tools.fixSQL(statements, true).trim();
    if (!input) throw new Error("Empty QZDFMDB2 batch");
    const ccsid = Number(this.config.sqlJobCcsid ?? 1208);
    if (!Number.isInteger(ccsid) || ccsid < 1 || ccsid > 65535) {
      throw new Error(`Invalid sqlJobCcsid: ${this.config.sqlJobCcsid}`);
    }
    // The SQL text is never part of the shell command: it goes to QZDFMDB2 on
    // the SSH channel's stdin. CHGJOB reads /dev/null so it cannot consume it.
    const script = [
      `system "CHGJOB CCSID(${ccsid})" </dev/null`,
      `system "call QSYS/QZDFMDB2 PARM('-d' '-i' '-t')"`
    ].join("; ");

    const output = await this.sendCommand({
      command: `${LOCALE} /QOpenSys/usr/bin/qsh -c ${Tools.shellQuote(script)}`,
      stdin: `${input}\n`,
      env: { QIBM_PASE_CCSID: String(ccsid) },
      signal: options.signal,
      requireCleanExit: true,
    });

    return output;
  }

  private async loadDefaultLibraryList() {
    let currentLibrary = "QGPL";
    this.defaultUserLibraries = [];
    const userLibraries: string[] = [];

    try {
      const liblResult = await this.sendQsh({ command: `liblist` });
      if (liblResult.code === 0) {
        const lines = (liblResult.stdout || "").split(`\n`);
        for (const line of lines) {
          if (!line.trim()) continue;
          const lib = line.substring(0, 10).trim();
          const type = line.substring(12).trim();
          switch (type) {
            case `USR`:
              if (lib) {
                userLibraries.push(lib);
                // QSYS cannot be removed from the library list
                if (lib !== `QSYS`) this.defaultUserLibraries.push(lib);
              }
              break;
            case `CUR`:
              if (lib) currentLibrary = lib;
              break;
          }
        }
      }
    } catch {
      // ignore, leave defaults
    }

    this.defaultUserLibraries = this.defaultUserLibraries.filter(Tools.distinct);
    if (!this.config.currentLibrary) {
      this.config.currentLibrary = currentLibrary;
    }
    if (!this.config.libraryList || this.config.libraryList.length === 0) {
      this.config.libraryList = this.defaultUserLibraries.length > 0 ? [...this.defaultUserLibraries] : userLibraries.filter(Tools.distinct);
    }

    await this.validateConfiguredLibraryList();
  }

  private async validateConfiguredLibraryList() {
    const libs = (this.config.libraryList || []).map(l => this.upperCaseName(l));
    if (libs.length === 0) return;

    const defaultLibs = Tools.sanitizeObjNamesForPase(this.defaultUserLibraries);
    const sanitized = Tools.sanitizeObjNamesForPase(libs);
    const commands = [
      `liblist -d ${IBMiClient.escapeForShell(defaultLibs.join(` `))}`,
      ...sanitized.map(lib => `liblist -a ${IBMiClient.escapeForShell(lib)}`)
    ].join(`; `);

    const result = await this.sendQsh({ command: commands });
    const output = [result.stderr, result.stdout].filter(Boolean).join("\n");
    if (output) {
      const bad = libs.filter(lib => {
        const re = new RegExp(`\\b${lib}\\b`, `i`);
        return re.test(output);
      });
      if (bad.length > 0) {
        this.config.libraryList = libs.filter(lib => !bad.includes(lib));
      }
    }
  }

  private async detectRemoteFeatures() {
    const featurePaths: Record<string, string[]> = {
      grep: ["/QOpenSys/pkgs/bin/grep", "/usr/bin/grep"],
      pfgrep: ["/QOpenSys/pkgs/bin/pfgrep"],
      find: ["/QOpenSys/pkgs/bin/find", "/usr/bin/find"],
      tar: ["/QOpenSys/pkgs/bin/tar", "/usr/bin/tar"],
      attr: ["/QOpenSys/pkgs/bin/attr"],
      iconv: ["/usr/bin/iconv", "/QOpenSys/pkgs/bin/iconv"],
      setccsid: ["/QOpenSys/pkgs/bin/setccsid"],
      stat: ["/QOpenSys/pkgs/bin/stat", "/usr/bin/stat"],
      ls: ["/QOpenSys/pkgs/bin/ls", "/usr/bin/ls"]
    };

    const discoveryCommand = Object.entries(featurePaths).map(([name, paths]) =>
      `for p in ${paths.map(Tools.shellQuote).join(" ")}; do ` +
      `if [ -x "$p" ]; then printf '%s=%s\\n' ${Tools.shellQuote(name)} "$p"; break; fi; done`
    ).join("; ");
    const result = await this.sendCommand({ command: discoveryCommand });
    for (const line of result.stdout.split(/\r?\n/)) {
      const separator = line.indexOf("=");
      if (separator <= 0) continue;
      const name = line.slice(0, separator);
      const featurePath = line.slice(separator + 1);
      if (Object.hasOwn(featurePaths, name) && featurePath) {
        this.remoteFeatures[name] = featurePath;
      }
    }

    // QZDFMDB2.PGM is in QSYS/QZDFMDB2 by default; treat as present
    this.remoteFeatures["QZDFMDB2.PGM"] = "/QSYS.LIB/QZDFMDB2.PGM";
  }
}

function hasSqlError(stderr: string) {
  return /(SQL\d{4}|SQLSTATE|CLI ERROR)/i.test(stderr);
}

function normalizeSqlError(stderr: string) {
  return stderr
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && !line.includes("Object is EN_US.UTF-8"))
    .join(" ");
}
