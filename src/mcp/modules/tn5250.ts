import type { McpContext } from "../context.js";
import type { ToolModule } from "./index.js";
import { EventEmitter } from "events";
import { clampNumber, enforceWritable, enforceWritableForPerson, getConnectionName, json } from "../tools.js";
import { getPassword } from "../../security/credentialStore.js";
import { checkClDenied } from "../policy.js";
import { REDACTED } from "../../security/redact.js";
import { Screen, Tn5250Client, Tn5250Field, TerminalType, aidForKey, checkTlsCertificate, hostKeyFor } from "../../ibmi/tn5250/index.js";
import { SUPPORTED_CCSIDS } from "../../ibmi/tn5250/ebcdic.js";
import { AID_WITHOUT_DATA } from "../../ibmi/tn5250/datastream.js";
import { LiveInput, LiveServer, startLiveServer } from "./tn5250Live.js";

/**
 * ibmi.tn5250.*: real TN5250 (5250 telnet) sessions on a saved connection: one, or several told apart by name.
 * The host comes from the saved connection; nothing on the screen is ever
 * sent to the IBM i until sendKeys presses an AID key (Enter, F-keys, ...).
 */

type Session = {
  /** What the session is kept and addressed by: the connection's name, or "CONNECTION#name" for one more on it. */
  key: string;
  /** The name of a session beyond the connection's first; the first has none. */
  name?: string;
  connectionName: string;
  host: string;
  port: number;
  tls: boolean;
  client: Tn5250Client;
  createdAt: string;
  lastKey?: string;
  /** Virtual device shown on the sign-on screen, used to end the job on disconnect. */
  device?: string;
  signedOn?: boolean;
  /** Who pressed or typed last: the agent (tools) or the person (live view). */
  lastActor?: Actor;
  /** How long Attn / SysReq wait for the host before the keyboard is unlocked again. */
  attnWaitMs?: number;
  /** When the person last typed or clicked in the live view. */
  personInputAt?: number;
};

type Actor = "agent" | "person";

const sessions = new Map<string, Session>();

/** "changed" (connectionName) whenever a session's screen or state may have changed. */
export const liveEvents = new EventEmitter();
liveEvents.setMaxListeners(100);

/** The agent waits this long after the person typed or clicked in the live view. */
export const PERSON_HOLD_MS = 4000;

let liveServer: LiveServer | undefined;
let liveServerStarting: Promise<LiveServer | undefined> | undefined;
/** Context of the MCP process, used for input that comes from the live view. */
let liveCtx: McpContext | undefined;

/** Replaceable dependencies (tests swap these). */
export const tn5250Deps = {
  getPassword: (connectionName: string): Promise<string | undefined> => getPassword(connectionName),
  checkCertificate: (info: { host: string; port: number; certificate: Buffer; authorized: boolean }) =>
    checkTlsCertificate({ host: info.host, port: info.port, certificate: info.certificate, authorized: info.authorized })
};

/** Keys handled on the local screen (nothing is sent to the IBM i), by every name they go by. */
const LOCAL_KEY_ALIASES: Record<string, string> = {
  TAB: "TAB", FIELDADVANCE: "TAB",
  BACKTAB: "BACKTAB", SHIFTTAB: "BACKTAB", FIELDBACKSPACE: "BACKTAB",
  HOME: "HOME",
  END: "END", ENDOFFIELD: "END",
  RESET: "RESET",
  ERASEEOF: "ERASEEOF", ERASEEOFIELD: "ERASEEOF", ERASEENDOFFIELD: "ERASEEOF",
  ERASEINPUT: "ERASEINPUT",
  FIELDEXIT: "FIELDEXIT",
  FIELDPLUS: "FIELDPLUS",
  FIELDMINUS: "FIELDMINUS",
  DUP: "DUP", DUPLICATE: "DUP",
  INSERT: "INSERT", INS: "INSERT",
  DELETE: "DELETE", DEL: "DELETE",
  UP: "UP", ARROWUP: "UP", CURSORUP: "UP",
  DOWN: "DOWN", ARROWDOWN: "DOWN", CURSORDOWN: "DOWN",
  LEFT: "LEFT", ARROWLEFT: "LEFT", CURSORLEFT: "LEFT", BACKSPACE: "LEFT",
  RIGHT: "RIGHT", ARROWRIGHT: "RIGHT", CURSORRIGHT: "RIGHT",
  NEWLINE: "NEWLINE"
};
const LOCAL_KEYS = new Set(Object.values(LOCAL_KEY_ALIASES));
/** How long Attn / SysReq wait for any answer before the keyboard is unlocked again. */
const HOST_KEY_ANSWER_MS = 2000;
const CONNECTION_NAME = { type: "string", description: "Saved IBM i connection name (defaults to the active connection)." };
const SESSION_NAME = {
  type: "string",
  description: "Which 5250 session on the connection, when it has more than one. Leave out for the connection's first session. On ibmi.tn5250.connect, pass a name (letters, digits, - or _, up to 16) to open or reuse that session, or \"new\" to open one more; the result's `session` is the name to pass to the other tools."
};
const TIMEOUT_MS = { type: "number", description: "How long to wait for the host, in milliseconds." };
const FIELD_ID = {
  type: "string",
  description: "Field id from readScreen (for example \"r6c53\"), its 1-based index, or \"command\" for a recognised command line (===>)."
};

const tools: ToolModule["tools"] = [
  {
    name: "ibmi.tn5250.connect",
    description:
      "Open a real TN5250 (5250 green-screen) session to the saved connection's host and return the first screen. " +
      "Port and TLS come from the connection settings tn5250Port / tn5250Tls (default 23, or 992 with TLS). " +
      "signOn=true signs on with the connection's stored user and password (never passed as arguments); it counts as sending keys, so read-only connections refuse it.",
    inputSchema: {
      type: "object",
      properties: {
        connectionName: CONNECTION_NAME, session: SESSION_NAME,
        port: { type: "number", description: "Override the telnet port (1-65535)." },
        tls: { type: "boolean", description: "Override TLS (default: tn5250Tls setting, else true for port 992)." },
        signOn: { type: "boolean", default: false, description: "Sign on with the stored credentials." },
        deviceName: { type: "string", description: "Virtual device name to request (1-10 characters)." },
        screenSize: { type: "string", enum: ["24x80", "27x132"], description: "27x132 announces an IBM-3477-FC display." },
        ccsid: {
          type: "number",
          description: `Single-byte EBCDIC code page for screen text (default: the tn5250Ccsid setting, else 37). Supported: ${SUPPORTED_CCSIDS.join(", ")}.`
        },
        timeoutMs: TIMEOUT_MS,
        approve: { type: "boolean", description: "Only used when the connection's approvalMode is \"agent\". By default the person is asked to confirm and this flag is ignored." }
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "ibmi.tn5250.readScreen",
    description:
      "Read the current 5250 screen: text rows, cursor, keyboard state and the input fields (id, position, length, label, protected/hidden flags, value). " +
      "Hidden (non-display, password-style) field contents are never returned.",
    inputSchema: { type: "object", properties: { connectionName: CONNECTION_NAME, session: SESSION_NAME }, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "ibmi.tn5250.setField",
    description:
      "Fill an input field on the local screen (nothing is sent until sendKeys presses an AID key such as Enter). " +
      "Identify the field by fieldId or by row/col. useStoredPassword=true fills a hidden field with the connection's stored password.",
    inputSchema: {
      type: "object",
      properties: {
        connectionName: CONNECTION_NAME, session: SESSION_NAME,
        fieldId: FIELD_ID,
        row: { type: "number", description: "1-based row of any position in the field." },
        col: { type: "number", description: "1-based column of any position in the field." },
        value: { type: "string" },
        useStoredPassword: { type: "boolean", description: "Fill a hidden field with the stored password instead of value." }
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "ibmi.tn5250.sendKeys",
    description:
      "Type text at the cursor and/or press keys, then wait for the host to answer. keys is a space-separated list: local keys " +
      "(Tab, BackTab, Home, End, Reset, EraseEOF, EraseInput, FieldExit, Field+, Field-, Dup, Insert, Delete, Up, Down, Left, Right, NewLine; " +
      "add *N to repeat, for example Down*3) and at most one host key at the end (Enter, F1-F24, PageUp, PageDown, Clear, Help, Print, Attn, SysReq). " +
      "As in IBM emulators, Esc is Attn (Attention, which opens the job's attention menu or program) and Shift+Esc is SysReq (System Request). " +
      "Pressing an AID key sends the screen to the IBM i: read-only connections refuse it, and text on a recognised command line (===>) is checked against the command policy as cl.run.",
    inputSchema: {
      type: "object",
      properties: {
        connectionName: CONNECTION_NAME, session: SESSION_NAME,
        text: { type: "string", description: "Text typed at the cursor before the keys." },
        keys: { type: "string", description: "Keys to press, separated by spaces, for example \"Enter\", \"F3\" or \"Tab Tab Enter\". Sent to the system: Enter, F1-F24, PageUp, PageDown, Help, Print, Clear, Attn (also Esc), SysReq. Handled on the screen: Tab, BackTab, Home, End, Reset, EraseEOF, EraseInput, FieldExit, FieldPlus, FieldMinus, Dup, Insert, Delete, Up, Down, Left, Right, NewLine." },
        cursorRow: { type: "number", description: "Move the cursor here (1-based) before typing." },
        cursorCol: { type: "number", description: "Move the cursor here (1-based) before typing." },
        timeoutMs: TIMEOUT_MS,
        approve: { type: "boolean", description: "Only used when the connection's approvalMode is \"agent\". By default the person is asked to confirm and this flag is ignored." }
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }
  },
  {
    name: "ibmi.tn5250.click",
    description:
      "Click on the 5250 screen the way an emulator mouse does: a click moves the cursor to row/col; a click on a function-key legend " +
      "(for example \"F3=Exit\") presses that key, and on \"More...\" presses PageDown; doubleClick moves the cursor and presses Enter. " +
      "Pressing a key goes through the same checks as sendKeys.",
    inputSchema: {
      type: "object",
      properties: {
        connectionName: CONNECTION_NAME, session: SESSION_NAME,
        row: { type: "number", description: "1-based row." },
        col: { type: "number", description: "1-based column." },
        doubleClick: { type: "boolean", default: false, description: "Move the cursor and press Enter." },
        hotspots: { type: "boolean", default: true, description: "Press the key named by a function-key legend under the click." },
        timeoutMs: TIMEOUT_MS,
        approve: { type: "boolean", description: "Only used when the connection's approvalMode is \"agent\". By default the person is asked to confirm and this flag is ignored." }
      },
      required: ["row", "col"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }
  },
  {
    name: "ibmi.tn5250.waitFor",
    description:
      "Wait until text appears on the screen and/or the keyboard unlocks (the host is waiting for input). With no text it waits for the keyboard.",
    inputSchema: {
      type: "object",
      properties: {
        connectionName: CONNECTION_NAME, session: SESSION_NAME,
        text: { type: "string", description: "Case-insensitive text to look for on any row." },
        keyboardUnlocked: { type: "boolean", description: "Also require the keyboard to be unlocked (default true when text is empty)." },
        timeoutMs: TIMEOUT_MS
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "ibmi.tn5250.snapshot",
    description: "Capture the screen as plain text plus the structured screen (hidden fields are blanked).",
    inputSchema: { type: "object", properties: { connectionName: CONNECTION_NAME, session: SESSION_NAME }, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "ibmi.tn5250.disconnect",
    description: "Close the TN5250 session (the IBM i ends or disconnects the interactive job as configured for the device).",
    inputSchema: { type: "object", properties: { connectionName: CONNECTION_NAME, session: SESSION_NAME }, additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }
];

async function handle(ctx: McpContext, name: string, args: any) {
  liveCtx = ctx;
  try {
    return await handleTool(ctx, name, args);
  } finally {
    const connectionName = args?.connectionName || ctx.activeName;
    const key = connectionName ? sessionKey(connectionName, safeSessionName(args)) : "";
    if (key && sessions.has(key)) liveEvents.emit("changed", key);
  }
}

async function handleTool(ctx: McpContext, name: string, args: any) {
  switch (name) {
    case "ibmi.tn5250.connect":
      return connect(ctx, args || {});
    case "ibmi.tn5250.readScreen":
      return json(sessionView(requireSession(ctx, args)));
    case "ibmi.tn5250.setField":
      return setField(ctx, args || {});
    case "ibmi.tn5250.sendKeys":
      return sendKeys(ctx, args || {});
    case "ibmi.tn5250.click":
      return click(ctx, args || {});
    case "ibmi.tn5250.waitFor":
      return waitFor(ctx, args || {});
    case "ibmi.tn5250.snapshot": {
      const session = requireSession(ctx, args);
      const view = sessionView(session);
      return json({ capturedAt: new Date().toISOString(), connectionName: session.connectionName, ...(session.name ? { session: session.name } : {}), plainText: view.text.join("\n"), screen: view });
    }
    case "ibmi.tn5250.disconnect": {
      const { connectionName, name, key } = sessionAddress(ctx, args);
      const session = sessions.get(key);
      const existed = closeSession(key);
      const endedJob = session?.signedOn && session.device ? await endDisconnectedJob(ctx, connectionName, session.device) : undefined;
      return json({ disconnected: existed, connectionName, ...(name ? { session: name } : {}), sessionKey: key, ...(endedJob ? { endedJob } : {}) });
    }
  }
  throw new Error(`Unknown tool: ${name}`);
}

async function connect(ctx: McpContext, args: any) {
  const asked = sessionAddress(ctx, args);
  const connectionName = asked.connectionName;
  // "new": one more session on the connection, under the first name that is free (the connection's own first, then 2, 3 ...).
  const name = asked.name === "new" ? nextSessionName(connectionName) : asked.name;
  const key = sessionKey(connectionName, name);
  const existing = sessions.get(key);
  if (existing && !existing.client.closed) {
    return json({ reused: true, ...sessionView(existing) });
  }
  if (existing) sessions.delete(key);

  const stored = await ctx.store.getConnection(connectionName);
  if (!stored) throw new Error(`Unknown connection: ${connectionName}`);
  const globalSettings = typeof (ctx.store as any).getSettings === "function" ? await (ctx.store as any).getSettings() : {};
  const settings = { ...(globalSettings || {}), ...(stored.settings || {}) } as Record<string, any>;

  const tlsSetting = typeof args.tls === "boolean" ? args.tls : typeof settings.tn5250Tls === "boolean" ? settings.tn5250Tls : undefined;
  const portSetting = args.port ?? settings.tn5250Port;
  const port = portSetting !== undefined ? requirePort(portSetting) : tlsSetting ? 992 : 23;
  const useTls = tlsSetting ?? port === 992;
  // A device name saved for the connection is its first session's: two sessions cannot sign on to one device.
  const deviceName = optionalDeviceName(args.deviceName ?? (name ? undefined : settings.tn5250DeviceName));
  const terminalType: TerminalType = args.screenSize === "27x132" ? "IBM-3477-FC" : "IBM-3179-2";
  const timeoutMs = clampNumber(args.timeoutMs, 20000, 1000, 120000);
  const ccsid = requireCcsid(args.ccsid ?? settings.tn5250Ccsid ?? 37);

  let password: string | undefined;
  if (args.signOn) {
    const conn = await ctx.ensureActive(connectionName);
    await enforceWritable(ctx, conn, "tn5250.signOn", { ...args, connectionName });
    password = await tn5250Deps.getPassword(connectionName);
    if (!password) throw new Error(`No stored password for ${connectionName}; signOn needs the connection's saved password`);
  }

  const client = new Tn5250Client({
    host: stored.host,
    port,
    tls: useTls,
    terminalType,
    deviceName,
    ccsid,
    // The password is only offered in the telnet negotiation when it is encrypted by TLS.
    autoSignOn: password && useTls ? { user: stored.username, password } : undefined,
    connectTimeoutMs: timeoutMs,
    checkCertificate: info => tn5250Deps.checkCertificate(info)
  });
  await client.connect();
  const attnWaitMs = settings.tn5250AttnWaitMs !== undefined ? clampNumber(settings.tn5250AttnWaitMs, HOST_KEY_ANSWER_MS, 250, 15000) : HOST_KEY_ANSWER_MS;
  const session: Session = { key, ...(name ? { name } : {}), connectionName, host: stored.host, port, tls: useTls, client, createdAt: new Date().toISOString(), attnWaitMs };
  sessions.set(key, session);
  client.on("update", () => liveEvents.emit("changed", key));
  client.on("close", () => liveEvents.emit("changed", key));
  if (settings.tn5250LiveView !== false) await ensureLiveServer(settings.tn5250LiveViewPort);

  try {
    let settled = await client.waitForSettled(timeoutMs);
    session.device = deviceFromScreen(client.screen) || deviceName;
    let signOn: Record<string, any> | undefined;
    if (password) {
      signOn = { method: client.autoSignOnOffered ? "telnet-environment" : "sign-on-screen" };
      const form = signOnFields(client.screen);
      if (form && settled) {
        if (client.screen.inputInhibited) client.screen.reset();
        client.screen.setFieldValue(form.user, stored.username);
        client.screen.setFieldValue(form.password, password);
        client.screen.cursor = form.password.start;
        client.sendKey("ENTER");
        session.lastKey = "ENTER";
        settled = await client.waitForSettled(timeoutMs);
        signOn.method = "sign-on-screen";
      }
      signOn.stillOnSignOnScreen = Boolean(signOnFields(client.screen));
      session.signedOn = !signOn.stillOnSignOnScreen;
    }
    return json({ ...sessionView(session), settled, ...(signOn ? { signOn } : {}) });
  } catch (err) {
    closeSession(key);
    throw err;
  }
}

/** The user and password fields of a sign-on style screen, if this is one. */
function signOnFields(screen: Screen) {
  const inputs = screen.inputFields();
  const password = inputs.find(f => f.hidden);
  if (!password) return undefined;
  const user = inputs.filter(f => !f.hidden && f.start < password.start).pop();
  return user ? { user, password } : undefined;
}

async function setField(ctx: McpContext, args: any) {
  const session = requireOpenSession(ctx, args);
  holdForPerson(session);
  const screen = session.client.screen;
  const field = resolveField(screen, args);
  if (!field) throw new Error(`TN5250 field not found: ${describeFieldRef(args)}`);
  if (field.bypass) throw new Error(`TN5250 field ${screen.fieldId(field)} is protected`);
  let value: string;
  if (args.useStoredPassword) {
    if (!field.hidden) throw new Error("useStoredPassword can only fill a hidden (non-display) field");
    const password = await tn5250Deps.getPassword(session.connectionName);
    if (!password) throw new Error(`No stored password for ${session.connectionName}`);
    value = password;
  } else {
    if (typeof args.value !== "string") throw new Error("value is required (or useStoredPassword=true)");
    value = args.value;
  }
  if (screen.inputInhibited) screen.reset();
  screen.setFieldValue(field, value);
  session.lastActor = "agent";
  return json(sessionView(session));
}

async function sendKeys(ctx: McpContext, args: any) {
  const session = requireOpenSession(ctx, args);
  holdForPerson(session);
  return json(await runInput(ctx, session, args, "agent"));
}

/** Type, press local keys and at most one host key; shared by the tools (agent) and the live view (person). */
async function runInput(ctx: McpContext, session: Session, args: any, actor: Actor) {
  const { client } = session;
  const screen = client.screen;
  const keys = parseKeys(args.keys);
  const text = typeof args.text === "string" ? args.text : undefined;
  if (keys.length === 0 && !text) throw new Error("keys or text is required");

  const aidIndex = keys.findIndex(isAidKey);
  for (const key of keys) {
    if (!LOCAL_KEYS.has(key) && !isAidKey(key)) {
      throw new Error(`Unsupported key: ${key}. Esc is Attn and Shift+Esc is SysReq; see the tool description for the key names.`);
    }
  }
  if (aidIndex >= 0 && aidIndex !== keys.length - 1) {
    throw new Error("Only one AID key (Enter, F1-F24, PageUp, ...) is allowed, and it must be the last key");
  }
  const timeoutMs = clampNumber(args.timeoutMs, 30000, 250, 300000);

  const autoReset = screen.inputInhibited;
  if (autoReset) screen.reset();
  if (args.cursorRow !== undefined || args.cursorCol !== undefined) {
    screen.setCursor(Number(args.cursorRow ?? screen.rowCol(screen.cursor).row), Number(args.cursorCol ?? screen.rowCol(screen.cursor).col));
  }
  if (text) screen.typeText(text);
  session.lastActor = actor;

  const localKeys = aidIndex >= 0 ? keys.slice(0, aidIndex) : keys;
  for (const key of localKeys) applyLocalKey(screen, key);

  let settled: boolean | undefined;
  let note: string | undefined;
  const aidKey = aidIndex >= 0 ? keys[aidIndex] : undefined;
  if (aidKey) {
    if (screen.keyboardLocked && !screen.inputInhibited && !["ATTN", "SYSREQ"].includes(aidKey)) {
      throw new Error("The keyboard is locked (the host has not finished); use ibmi.tn5250.waitFor first, or Attn/SysReq");
    }
    const conn = await ctx.ensureActive(session.connectionName);
    const gateArgs = { ...args, connectionName: session.connectionName };
    const aid = aidForKey(aidKey);
    const commands = aid !== undefined && !AID_WITHOUT_DATA.has(aid) ? commandLineEntries(screen) : [];
    const gate = actor === "person" ? enforceWritableForPerson : enforceWritable;
    if (commands.length > 0) {
      // Text on a command line is run as CL by the host, so it gets the cl.run checks.
      for (const command of commands) await gate(ctx, conn, "cl.run", { ...gateArgs, command, environment: "ile" });
    } else {
      await gate(ctx, conn, "tn5250.sendKeys", gateArgs);
    }
    const hostKey = aidKey === "ATTN" || aidKey === "SYSREQ";
    const wasLocked = screen.keyboardLocked;
    const recordsBefore = client.recordsReceived;
    client.sendKey(aidKey);
    session.lastKey = aidKey;
    if (hostKey) {
      // The host may not answer Attn (no attention program) or SysReq; don't leave the keyboard locked forever.
      const startedAt = Date.now();
      const waitMs = Math.min(timeoutMs, session.attnWaitMs ?? HOST_KEY_ANSWER_MS);
      const answered = await client.waitFor(() => client.recordsReceived > recordsBefore, waitMs);
      if (!answered) {
        screen.keyboardLocked = wasLocked;
        settled = !wasLocked;
        note = aidKey === "ATTN"
          ? "This screen has no attention menu: no attention program is active here. Use F3 to exit or F12 to cancel to go back. The keyboard was unlocked again."
          : "The host did not answer System Request on this screen. The keyboard was unlocked again.";
      } else {
        settled = await client.waitForSettled(Math.max(250, timeoutMs - (Date.now() - startedAt)));
      }
    } else {
      settled = await client.waitForSettled(timeoutMs);
    }
  }
  return {
    ...sessionView(session),
    ...(aidKey ? { sent: aidKey, settled } : {}),
    ...(note ? { note } : {}),
    ...(autoReset ? { autoReset: true } : {})
  };
}

async function click(ctx: McpContext, args: any) {
  const session = requireOpenSession(ctx, args);
  holdForPerson(session);
  return json(await runClick(ctx, session, args, "agent"));
}

async function runClick(ctx: McpContext, session: Session, args: any, actor: Actor) {
  const screen = session.client.screen;
  const row = Number(args.row);
  const col = Number(args.col);
  screen.address(row, col); // validates the position
  const key = args.doubleClick ? "ENTER" : args.hotspots === false ? undefined : screen.hotspotAt(row, col);
  if (key) {
    return runInput(ctx, session, { connectionName: session.connectionName, cursorRow: row, cursorCol: col, keys: key, timeoutMs: args.timeoutMs, approve: args.approve }, actor);
  }
  if (screen.inputInhibited) screen.reset();
  screen.setCursor(row, col);
  screen.version += 1;
  session.lastActor = actor;
  return sessionView(session);
}

/** The agent must not type over the person: refuse while they are using the live view. */
function holdForPerson(session: Session) {
  if (session.personInputAt && Date.now() - session.personInputAt < PERSON_HOLD_MS) {
    throw new Error("The person is typing in the live 5250 view. Wait a few seconds, read the screen again (ibmi.tn5250.readScreen) and then continue.");
  }
}

async function ensureLiveServer(port?: unknown) {
  if (liveServer) return liveServer;
  if (!liveServerStarting) {
    const preferred = Number.isInteger(Number(port)) && Number(port) >= 0 && Number(port) <= 65535 && port !== undefined ? Number(port) : 3981;
    liveServerStarting = startLiveServer(liveProvider, preferred)
      .then(server => { liveServer = server; return server; })
      .catch(() => undefined)
      .finally(() => { liveServerStarting = undefined; });
  }
  return liveServerStarting;
}

/** What the live view server reads and drives. */
const liveProvider = {
  events: liveEvents,
  list: () => [...sessions.values()].map(session => ({
    key: session.key,
    ...(session.name ? { session: session.name } : {}),
    connectionName: session.connectionName,
    host: session.host,
    connected: !session.client.closed,
    signedOn: Boolean(session.signedOn),
    lastActor: session.lastActor
  })),
  screen: (connectionName: string) => {
    const session = sessions.get(connectionName);
    if (!session) return undefined;
    const screen = session.client.screen;
    return { ...sessionView(session), runs: screen.renderRuns(), personHoldMs: PERSON_HOLD_MS };
  },
  input: async (connectionName: string, input: LiveInput) => {
    const session = sessions.get(connectionName);
    if (!session) throw new Error(`No 5250 session for ${connectionName}`);
    if (session.client.closed) throw new Error(`The 5250 session for ${connectionName} is closed`);
    if (!liveCtx) throw new Error("The MCP server is not ready");
    session.personInputAt = Date.now();
    try {
      if (input.click) {
        return await runClick(liveCtx, session, { ...input.click, timeoutMs: 30000 }, "person");
      }
      return await runInput(liveCtx, session, {
        connectionName: session.connectionName,
        text: input.text,
        keys: input.keys,
        cursorRow: input.cursorRow,
        cursorCol: input.cursorCol,
        timeoutMs: 30000
      }, "person");
    } finally {
      session.personInputAt = Date.now();
      liveEvents.emit("changed", connectionName);
    }
  }
};

/** Address of the live view for a session, once the live view server runs. */
export function liveViewUrl(connectionName: string) {
  return liveServer?.urlFor(connectionName);
}

/** For tests: stop the live view server. */
export async function stopLiveServer() {
  const server = liveServer;
  liveServer = undefined;
  await server?.close();
}

async function waitFor(ctx: McpContext, args: any) {
  const session = requireSession(ctx, args);
  const { client } = session;
  const timeoutMs = clampNumber(args?.timeoutMs, 5000, 100, 300000);
  const text = typeof args?.text === "string" && args.text.length > 0 ? args.text.toLowerCase() : undefined;
  const needUnlock = typeof args?.keyboardUnlocked === "boolean" ? args.keyboardUnlocked : !text;
  const matched = await client.waitFor(() => {
    if (text && !client.screen.renderRows().some(row => row.toLowerCase().includes(text))) return false;
    return !needUnlock || client.isReady();
  }, timeoutMs);
  return json({ matched, text: args?.text, keyboardUnlocked: needUnlock, timeoutMs, screen: sessionView(session) });
}

function applyLocalKey(screen: Screen, key: string) {
  switch (key) {
    case "TAB": screen.tab(); break;
    case "BACKTAB": screen.backTab(); break;
    case "HOME": screen.home(); break;
    case "END": screen.endOfField(); break;
    case "RESET": screen.reset(); break;
    case "ERASEEOF": screen.eraseToEndOfField(); break;
    case "ERASEINPUT": screen.eraseInput(); break;
    case "FIELDEXIT": screen.fieldExit(); break;
    case "FIELDPLUS": screen.fieldSign(false); break;
    case "FIELDMINUS": screen.fieldSign(true); break;
    case "DUP": screen.dup(); break;
    case "INSERT": screen.toggleInsert(); break;
    case "DELETE": screen.deleteChar(); break;
    case "UP": screen.moveCursor(-1, 0); break;
    case "DOWN": screen.moveCursor(1, 0); break;
    case "LEFT": screen.moveCursor(0, -1); break;
    case "RIGHT": screen.moveCursor(0, 1); break;
    case "NEWLINE": screen.newLine(); break;
  }
}

function isAidKey(key: string) {
  return key === "ATTN" || key === "SYSREQ" || aidForKey(key) !== undefined;
}

/**
 * Key names to canonical keys. Accepts "Field+", "Field-", "Shift+Tab",
 * "Shift+Esc", "Tab+Enter" style chords and "Down*3" repeats.
 */
export function parseKeys(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  const text = String(value).replace(/\bshift\s*\+\s*/gi, "SHIFT+");
  const out: string[] = [];
  for (const raw of text.split(/[\s,]+/).filter(Boolean)) {
    const repeat = /^(.+?)\*(\d{1,3})$/.exec(raw);
    const token = repeat ? repeat[1] : raw;
    const count = repeat ? Number(repeat[2]) : 1;
    const keys = canonicalKeys(token);
    if (repeat && (keys.length !== 1 || !LOCAL_KEYS.has(keys[0]))) throw new Error(`Only a single local key can be repeated: ${raw}`);
    if (count < 1 || count > 200) throw new Error(`Repeat count must be 1-200: ${raw}`);
    for (let n = 0; n < count; n += 1) out.push(...keys);
  }
  return out;
}

function canonicalKeys(token: string): string[] {
  const upper = token.toUpperCase().replace(/_/g, "");
  if (upper === "FIELD+") return ["FIELDPLUS"];
  if (upper === "FIELD-") return ["FIELDMINUS"];
  if (upper.startsWith("SHIFT+")) return [canonicalKey(`SHIFT${upper.substring(6)}`)];
  return upper.split("+").filter(Boolean).map(canonicalKey);
}

function canonicalKey(name: string) {
  const key = name.replace(/-/g, "");
  return LOCAL_KEY_ALIASES[key] || hostKeyFor(key) || key;
}

/**
 * Text in command lines (fields labelled ===>). Unmodified ones are included
 * too, since a Read Input Fields response sends every field.
 */
function commandLineEntries(screen: Screen) {
  const rows = screen.renderRows();
  return screen.fields
    .filter(f => screen.isCommandLine(f, rows))
    .map(f => screen.fieldText(f).trim())
    .filter(Boolean);
}

function resolveField(screen: Screen, args: any): Tn5250Field | undefined {
  if (args?.fieldId !== undefined && args.fieldId !== null && String(args.fieldId).trim() !== "") {
    const id = String(args.fieldId).trim().toLowerCase();
    if (id === "command") {
      const rows = screen.renderRows();
      return screen.fields.find(f => screen.isCommandLine(f, rows));
    }
    if (/^\d+$/.test(id)) return screen.fields[Number(id) - 1];
    const match = /^r(\d+)c(\d+)$/.exec(id);
    if (match) return screen.fields.find(f => screen.fieldId(f) === `r${Number(match[1])}c${Number(match[2])}`);
    return undefined;
  }
  if (args?.row !== undefined && args?.col !== undefined) {
    return screen.fieldAt(screen.address(Number(args.row), Number(args.col)));
  }
  throw new Error("fieldId or row and col are required");
}

function describeFieldRef(args: any) {
  return args?.fieldId !== undefined ? String(args.fieldId) : `row ${args?.row} column ${args?.col}`;
}

function sessionView(session: Session) {
  const { client } = session;
  return {
    connectionName: session.connectionName,
    ...(session.name ? { session: session.name } : {}),
    sessionKey: session.key,
    host: session.host,
    port: session.port,
    tls: session.tls,
    terminalType: client.terminalType,
    connected: !client.closed,
    ...(client.closed ? { closeReason: client.closeReason } : {}),
    lastKey: session.lastKey,
    ...(session.lastActor ? { lastActor: session.lastActor } : {}),
    ...(session.personInputAt && Date.now() - session.personInputAt < PERSON_HOLD_MS ? { personTyping: true } : {}),
    ...(liveServer ? { liveViewUrl: liveServer.urlFor(session.key) } : {}),
    ...client.screen.view(),
    ...(client.screen.warnings.length > 0 ? { warnings: client.screen.warnings.slice(-5) } : {})
  };
}

function requireSession(ctx: McpContext, args: any): Session {
  const { connectionName, name, key } = sessionAddress(ctx, args);
  const session = sessions.get(key);
  if (!session) {
    const others = [...sessions.values()].filter(s => s.connectionName === connectionName).map(s => s.name || "(the first, no name)");
    throw new Error(
      `TN5250 session ${name ? `"${name}" ` : ""}for ${connectionName} not found. Call ibmi.tn5250.connect first.` +
      (others.length > 0 ? ` Sessions open on ${connectionName}: ${others.join(", ")}; pass \`session\` to name one.` : "")
    );
  }
  return session;
}

function requireOpenSession(ctx: McpContext, args: any): Session {
  const session = requireSession(ctx, args);
  if (session.client.closed) {
    throw new Error(`TN5250 session for ${session.connectionName}${session.name ? ` ("${session.name}")` : ""} is closed (${session.client.closeReason}). Call ibmi.tn5250.connect again.`);
  }
  return session;
}

/** The "Device:" value on a sign-on screen. */
function deviceFromScreen(screen: Screen) {
  for (const line of screen.renderRows()) {
    const match = /\bDevice[ .]*:\s+([A-Z#@$][A-Z0-9#@$_]{0,9})\b/.exec(line);
    if (match) return match[1];
  }
  return undefined;
}

/**
 * Closing the socket leaves a signed-on job disconnected (DSC) until the system
 * ends it. End our own job for that device right away; best effort.
 */
async function endDisconnectedJob(ctx: McpContext, connectionName: string, device: string) {
  try {
    const conn: any = await ctx.ensureActive(connectionName);
    if (!/^[A-Z#@$][A-Z0-9#@$_]{0,9}$/.test(device)) return undefined;
    // Tidying up is still a change: a read-only connection or profile, or ENDJOB in denyCommands, leaves the job
    // to the system, which ends disconnected jobs on its own (QDSCJOBITV).
    const policy = ctx.getPolicy(connectionName);
    if (conn.getConfig?.()?.readOnlyMode || policy.profile === "read-only" || checkClDenied(policy, "ENDJOB")) return undefined;
    for (let attempt = 0; attempt < 5; attempt++) {
      // Only a disconnected job of the signed-on user on that device.
      const rows: any[] = await conn.runSQL(
        `select job_name from table(qsys2.active_job_info(job_name_filter => '${device}')) x ` +
        `where job_status = 'DSC' and job_name like '%/' concat current user concat '/%'`
      );
      const job = rows?.[0]?.JOB_NAME;
      if (job && /^\d{6}\/[A-Z0-9#@$_]{1,10}\/[A-Z0-9#@$_]{1,10}$/.test(job)) {
        const result = await conn.runCL(`ENDJOB JOB(${job}) OPTION(*IMMED)`);
        return result?.code === 0 ? job : undefined;
      }
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  } catch {
    // the system ends disconnected jobs on its own (QDSCJOBITV)
  }
  return undefined;
}

function closeSession(key: string) {
  const session = sessions.get(key);
  if (!session) return false;
  session.client.close();
  sessions.delete(key);
  liveEvents.emit("changed", key);
  return true;
}

const SESSION_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,15}$/;

/** A connection's first session is kept by the connection's name; one more by "CONNECTION#name". */
function sessionKey(connectionName: string, name?: string) {
  return name ? `${connectionName}#${name}` : connectionName;
}

/** The session name in the arguments, or undefined for the connection's first session. */
function sessionNameOf(args: any): string | undefined {
  const raw = args?.session;
  if (raw === undefined || raw === null || String(raw).trim() === "") return undefined;
  const name = String(raw).trim();
  if (!SESSION_NAME_RE.test(name)) throw new Error(`Invalid session name: ${raw}. Use up to 16 letters, digits, - or _.`);
  return name;
}

function safeSessionName(args: any): string | undefined {
  try {
    return sessionNameOf(args);
  } catch {
    return undefined;
  }
}

/** Which session a tool call is about. */
function sessionAddress(ctx: McpContext, args: any) {
  const connectionName = getConnectionName(ctx, args);
  const name = sessionNameOf(args);
  return { connectionName, name, key: sessionKey(connectionName, name) };
}

/** The name one more session on a connection gets: none while its first is not open, then 2, 3 ... */
function nextSessionName(connectionName: string): string | undefined {
  if (!sessions.has(sessionKey(connectionName))) return undefined;
  for (let n = 2; ; n++) if (!sessions.has(sessionKey(connectionName, String(n)))) return String(n);
}

function requireCcsid(value: unknown) {
  const ccsid = Number(value);
  if (!SUPPORTED_CCSIDS.includes(ccsid)) {
    throw new Error(`Unsupported TN5250 CCSID: ${value}. Supported single-byte code pages: ${SUPPORTED_CCSIDS.join(", ")}`);
  }
  return ccsid;
}

function requirePort(value: unknown) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Invalid TN5250 port: ${value}`);
  return port;
}

function optionalDeviceName(value: unknown) {
  if (value === undefined || value === null || String(value).trim() === "") return undefined;
  const name = String(value).trim().toUpperCase();
  if (!/^[A-Z#@$][A-Z0-9#@$_]{0,9}$/.test(name)) throw new Error(`Invalid deviceName: ${value}`);
  return name;
}

/**
 * Hide what is typed into hidden (non-display) fields from logs and audit.
 * When the target field cannot be determined the value is hidden too.
 */
function redactArgs(ctx: McpContext, name: string, args: any) {
  if (!args || typeof args !== "object") return args;
  if (name !== "ibmi.tn5250.setField" && name !== "ibmi.tn5250.sendKeys") return args;
  let hidden = true;
  try {
    const session = sessions.get(sessionKey(args.connectionName || ctx.activeName || "", safeSessionName(args)));
    if (session) {
      const screen = session.client.screen;
      if (name === "ibmi.tn5250.setField") {
        const field = resolveField(screen, args);
        hidden = !field || field.hidden;
      } else {
        const cursor = args.cursorRow !== undefined || args.cursorCol !== undefined
          ? screen.address(Number(args.cursorRow ?? screen.rowCol(screen.cursor).row), Number(args.cursorCol ?? screen.rowCol(screen.cursor).col))
          : screen.cursor;
        const field = screen.fieldAt(cursor);
        hidden = !field || field.hidden;
      }
    }
  } catch {
    hidden = true;
  }
  if (!hidden) return args;
  const copy = { ...args };
  if (name === "ibmi.tn5250.setField" && "value" in copy) copy.value = REDACTED;
  if (name === "ibmi.tn5250.sendKeys" && "text" in copy) copy.text = REDACTED;
  return copy;
}

function onDisconnect(connectionName?: string) {
  if (connectionName) {
    // Every session on the connection, its first and the named ones.
    for (const session of [...sessions.values()]) if (session.connectionName === connectionName) closeSession(session.key);
    return;
  }
  for (const name of [...sessions.keys()]) closeSession(name);
}

export const tn5250Module: ToolModule = { tools, handle, redactArgs, onDisconnect };
