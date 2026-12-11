/* mcp-for-i documentation: search, theme, copy buttons, filters. No dependencies. */
(function () {
  'use strict'
  var base = document.body.dataset.base || ''
  var $ = function (sel, from) { return (from || document).querySelector(sel) }
  var $$ = function (sel, from) { return Array.prototype.slice.call((from || document).querySelectorAll(sel)) }
  var esc = function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') }

  // ---- light and dark
  var themeButton = $('.theme-button')
  if (themeButton) {
    themeButton.addEventListener('click', function () {
      var now = document.documentElement.dataset.theme || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      var next = now === 'dark' ? 'light' : 'dark'
      document.documentElement.dataset.theme = next
      try { localStorage.setItem('mcpfori-theme', next) } catch (e) { /* private mode */ }
    })
  }

  // ---- the list of pages on a small screen
  var menuButton = $('.menu-button')
  if (menuButton) {
    menuButton.addEventListener('click', function () { document.body.classList.toggle('menu-open') })
    $('.main').addEventListener('click', function () { document.body.classList.remove('menu-open') })
  }
  var current = $('.side-link.on')
  if (current && current.scrollIntoView) current.scrollIntoView({ block: 'center' })

  // ---- copy
  function copied(button, was) {
    button.classList.add('done')
    button.textContent = 'Copied'
    setTimeout(function () { button.classList.remove('done'); button.textContent = was }, 1400)
  }
  function copy(text, button) {
    var was = button.textContent
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { copied(button, was) }, function () {})
    else {
      var area = document.createElement('textarea')
      area.value = text
      document.body.appendChild(area)
      area.select()
      try { document.execCommand('copy'); copied(button, was) } catch (e) { /* nothing to do */ }
      area.remove()
    }
  }
  document.addEventListener('click', function (e) {
    var button = e.target.closest && e.target.closest('.copy, .copy-name')
    if (!button) return
    if (button.dataset.copy) copy(button.dataset.copy, button)
    else copy($('pre', button.closest('.code')).innerText, button)
  })

  // ---- "on this page": mark where the reader is
  var tocLinks = $$('.toc-link')
  if (tocLinks.length && 'IntersectionObserver' in window) {
    var byId = {}
    tocLinks.forEach(function (a) { byId[decodeURIComponent(a.getAttribute('href').slice(1))] = a })
    var seen = {}
    var watch = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { seen[en.target.id] = en.isIntersecting })
      var first = tocLinks.filter(function (a) { return seen[decodeURIComponent(a.getAttribute('href').slice(1))] })[0]
      if (!first) return
      tocLinks.forEach(function (a) { a.classList.toggle('on', a === first) })
      if (first.scrollIntoView) first.scrollIntoView({ block: 'nearest' })
    }, { rootMargin: '-64px 0px -65% 0px' })
    Object.keys(byId).forEach(function (id) { var el = document.getElementById(id); if (el) watch.observe(el) })
  }

  // ---- the reference: show only one kind, and narrow by words
  var chips = $$('.chip')
  var filterBox = $('.tool-filter')
  var kind = 'all'
  function narrow() {
    var words = filterBox ? filterBox.value.toLowerCase().split(/\s+/).filter(Boolean) : []
    var any = false
    $$('.tool, .all-tools tr').forEach(function (el) {
      var show = (kind === 'all' || el.dataset.kind === kind) && words.every(function (w) { return el.textContent.toLowerCase().indexOf(w) >= 0 })
      el.hidden = !show
      if (show) any = true
    })
    $$('.family').forEach(function (f) { f.hidden = !$$('.tool:not([hidden]), .all-tools tr:not([hidden])', f).length })
    var none = $('.filter-none')
    if (none) none.hidden = any
  }
  chips.forEach(function (chip) {
    chip.addEventListener('click', function () {
      kind = chip.dataset.kind
      chips.forEach(function (c) { c.classList.toggle('on', c.dataset.kind === kind) })
      narrow()
    })
  })
  if (filterBox) filterBox.addEventListener('input', narrow)
  // A link straight to a tool must not land on one that is filtered away.
  window.addEventListener('hashchange', function () {
    var el = document.getElementById(decodeURIComponent(location.hash.slice(1)))
    if (el && el.hidden) { kind = 'all'; chips.forEach(function (c) { c.classList.toggle('on', c.dataset.kind === 'all') }); if (filterBox) filterBox.value = ''; narrow(); el.scrollIntoView() }
  })

  // ---- search
  var index = window.SEARCH_INDEX || []
  var panel = $('.search')
  var input = $('.search input')
  var results = $('.search-results')
  var hits = []
  var at = 0
  var before = null

  function score(entry, words, whole) {
    var title = entry.t.toLowerCase()
    var rest = ((entry.s || '') + ' ' + (entry.x || '') + ' ' + entry.k).toLowerCase()
    var total = 0
    for (var i = 0; i < words.length; i++) {
      var w = words[i]
      var where = title.indexOf(w)
      if (where === 0) total += 12
      else if (where > 0) total += /[.\s-]/.test(title.charAt(where - 1)) ? 9 : 6
      else if (rest.indexOf(w) >= 0) total += 2
      else return 0
    }
    if (title === whole) total += 30
    if (entry.k === 'Tool') total += 2
    if (entry.k === 'Guide') total += 3
    return total
  }
  function find(text) {
    var whole = text.trim().toLowerCase()
    var words = whole.split(/\s+/).filter(Boolean)
    if (!words.length) return index.filter(function (e) { return e.k === 'Guide' }).slice(0, 8)
    return index
      .map(function (e) { return { e: e, s: score(e, words, whole) } })
      .filter(function (x) { return x.s > 0 })
      .sort(function (a, b) { return b.s - a.s || a.e.t.length - b.e.t.length })
      .slice(0, 30)
      .map(function (x) { return x.e })
  }
  function draw() {
    if (!hits.length) { results.innerHTML = '<div class="search-empty">Nothing found. Try a tool name such as <code>sql.query</code>, or a word such as "spool".</div>'; return }
    results.innerHTML = hits.map(function (h, i) {
      return '<a class="hit' + (i === at ? ' on' : '') + '" role="option" aria-selected="' + (i === at) + '" href="' + base + h.u + '"><span class="hit-title' + (h.k === 'Tool' ? ' mono' : '') + '">' + esc(h.t) + '</span><span class="hit-kind">' + esc(h.k) + '</span>' + (h.s ? '<span class="hit-text">' + esc(h.s) + '</span>' : '') + '</a>'
    }).join('')
    var on = $('.hit.on', results)
    if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest' })
  }
  function openSearch() {
    if (!panel || !panel.hidden) return
    before = document.activeElement
    panel.hidden = false
    input.value = ''
    hits = find('')
    at = 0
    draw()
    input.focus()
  }
  function closeSearch() {
    if (!panel || panel.hidden) return
    panel.hidden = true
    if (before && before.focus) before.focus()
  }
  if (panel) {
    $('.search-button').addEventListener('click', openSearch)
    panel.addEventListener('mousedown', function (e) { if (e.target === panel) closeSearch() })
    input.addEventListener('input', function () { hits = find(input.value); at = 0; draw() })
    results.addEventListener('click', function (e) { if (e.target.closest('.hit')) setTimeout(closeSearch, 0) })
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); at = Math.min(hits.length - 1, at + 1); draw() }
      else if (e.key === 'ArrowUp') { e.preventDefault(); at = Math.max(0, at - 1); draw() }
      else if (e.key === 'Enter' && hits[at]) { e.preventDefault(); var to = base + hits[at].u; closeSearch(); location.href = to }
    })
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') return closeSearch()
      var typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target.tagName || '')) || e.target.isContentEditable
      if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) { e.preventDefault(); openSearch() }
    })
  }
})()
