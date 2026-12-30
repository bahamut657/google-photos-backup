// The page of a profile. Everything that comes from the server is inserted as text, never as markup.

const $ = id => document.getElementById(id)

let status = null
// the profile the answers belong to: a late answer after a logout must not be shown
let session = 0

const api = async (method, path, body) => {
  const response = await fetch(path, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(data.error || 'Il server non risponde correttamente.')
    error.status = response.status
    throw error
  }
  return data
}

// true while the message tells of a failed automatic update: the next one that succeeds takes it away
let updateFailed = false

const showMessage = (text, fromUpdate = false) => {
  updateFailed = fromUpdate
  $('message').textContent = text
  $('message').hidden = !text
}

const failed = (error, fromUpdate = false) => {
  if (error.status === 401 && status) {
    showLogin()
    showMessage('L’accesso è scaduto: entra di nuovo.')
  } else showMessage(error.status ? error.message : 'Il server non è raggiungibile.', fromUpdate)
}

// a command of the user: shows the refusal, and the state as it is now
const command = async (path, body) => {
  showMessage('')
  try {
    render(await api('POST', path, body ?? {}))
    return true
  } catch (error) {
    failed(error)
    await refresh()
    return false
  }
}

/* --- login --- */

const showLogin = async () => {
  session++
  status = null
  closeLinkView()
  $('delete').checked = false
  $('delete-dialog').close()
  $('paste').value = ''
  $('log').textContent = ''
  $('profile-view').hidden = true
  $('who').hidden = true
  $('login-view').hidden = false
  const { names } = await api('GET', '/api/profiles')
  $('login-name').replaceChildren(...names.map(name => new window.Option(name, name)))
  $('login-form').hidden = names.length === 0
  $('no-profiles').hidden = names.length > 0
}

$('login-form').addEventListener('submit', async event => {
  event.preventDefault()
  showMessage('')
  try {
    await api('POST', '/api/login', { name: $('login-name').value, password: $('login-password').value })
    $('login-password').value = ''
    await refresh()
  } catch (error) {
    showMessage(error.message)
  }
})

$('logout').addEventListener('click', async () => {
  await api('POST', '/api/logout', {}).catch(() => {})
  showMessage('')
  await showLogin()
})

/* --- the profile --- */

const outcomes = {
  completed: 'completato',
  interrupted: 'interrotto',
  failed: 'fallito',
  'session-invalid': 'non eseguito: la sessione Google è scaduta, collega di nuovo l’account'
}

const googleStates = {
  linked: 'Account collegato.',
  none: 'Account non collegato.',
  expired: 'La sessione Google è scaduta: collega di nuovo l’account.'
}

const startStates = {
  ok: 'Il prossimo download parte da questa foto.',
  missing: 'Non ancora scelto.',
  invalid: 'Quello salvato non è l’indirizzo di una foto: cercane o incollane uno nuovo.',
  trashed: 'La foto da cui ripartire è stata spostata nel cestino: cercane o incollane una nuova.'
}

const missingStep = () => {
  if (status.login !== 'linked') return 'Per avviare il download, prima collega Google Foto.'
  if (status.startPoint.state === 'missing') return 'Per avviare il download, prima scegli il punto di partenza.'
  if (status.startPoint.state === 'invalid') return 'Per avviare il download, scegli un punto di partenza valido.'
  if (status.startPoint.state === 'trashed') return 'Per avviare il download, scegli un nuovo punto di partenza.'
  return null
}

const link = (element, url) => {
  element.hidden = !url
  if (url) element.href = url
  else element.removeAttribute('href')
}

const item = text => {
  const element = document.createElement('li')
  element.textContent = text
  return element
}

const renderSearch = () => {
  const { activity, lastSearch } = status
  const running = activity?.kind === 'search'
  const found = running ? null : lastSearch?.search
  let text = ''
  if (running) {
    text = activity.status === 'queued' ? `Ricerca in coda, posizione ${activity.position}.` : 'Ricerca in corso…'
  } else if (lastSearch?.outcome === 'failed') text = 'La ricerca non è riuscita. Riprova o incolla un indirizzo.'
  else if (lastSearch?.outcome === 'interrupted') text = 'Ricerca interrotta.'
  else if (found && !found.photo) {
    text =
      found.reason === 'empty'
        ? 'La libreria risulta vuota: nessuna foto da proporre. Puoi incollare un indirizzo.'
        : 'Non è stata raggiunta la fine della libreria: nessuna foto da proporre. Incolla un indirizzo.'
  }
  $('search-state').textContent = text
  $('search-state').hidden = !text
  $('proposal').hidden = !found?.photo
  if (found?.photo) {
    $('proposal-label').textContent = found.photo.label
    link($('proposal-url'), found.photo.url)
  }
}

const renderActivity = () => {
  const { activity } = status
  $('activity').hidden = !activity
  if (!activity) return
  const what = activity.kind === 'search' ? 'Ricerca' : 'Download'
  const deleting = activity.phase === 'deletion'
  let text
  if (activity.status === 'queued') text = `${what} in coda, posizione ${activity.position}: parte da solo.`
  else if (activity.kind === 'search') text = 'Ricerca del punto di partenza in corso.'
  else if (deleting) text = `Spostamento nel cestino in corso (${activity.visited} elementi visitati).`
  else text = `Download in corso: ${activity.visited} elementi visitati.`
  $('activity-state').textContent = text
  $('stop').textContent = activity.status === 'queued' ? 'Togli dalla coda' : 'Interrompi'
  $('stop').disabled = deleting
  $('no-stop').hidden = !deleting
}

const renderResult = () => {
  const { lastRun, activity } = status
  const show = lastRun && activity?.kind !== 'run'
  $('result').hidden = !show
  if (!show) return
  const when = new Date(lastRun.endedAt).toLocaleString('it-IT')
  $('result-state').textContent = `Ultimo download (${when}): ${outcomes[lastRun.outcome]}.`
  const details = []
  const summary = lastRun.summary
  if (summary) {
    const { sequences, deletion } = summary
    details.push(item(`Elementi visitati: ${lastRun.visited}`))
    details.push(
      item(
        `Sequenze: ${sequences.found}, foto scaricate dalle sequenze: ${sequences.photos}, incomplete: ${sequences.incomplete.length}`
      )
    )
    for (const url of sequences.incomplete) {
      const anchor = document.createElement('a')
      anchor.textContent = 'Sequenza incompleta'
      anchor.target = '_blank'
      anchor.rel = 'noopener'
      if (url.startsWith('https://photos.google.com/')) anchor.href = url
      const entry = document.createElement('li')
      entry.append(anchor)
      details.push(entry)
    }
    if (deletion) {
      details.push(
        item(`Nel cestino: ${deletion.trashed}, saltati: ${deletion.skipped}, non riusciti: ${deletion.failed}`)
      )
    }
  }
  $('result-details').replaceChildren(...details)
}

const render = next => {
  status = next
  $('login-view').hidden = true
  $('who').hidden = false
  $('who-name').textContent = status.name

  if (status.linking) return openLinkView()
  if (linkView.open) return
  $('profile-view').hidden = false

  const busy = !!status.activity
  $('google-state').textContent = googleStates[status.login]
  $('link').textContent = status.login === 'none' ? 'Collega Google Foto' : 'Collega di nuovo Google Foto'
  $('link').disabled = busy

  $('start-state').textContent = startStates[status.startPoint.state]
  link($('start-url'), status.startPoint.state === 'ok' ? status.startPoint.url : null)
  $('search').disabled = busy || status.login !== 'linked'
  $('confirm').disabled = busy
  $('reject').disabled = busy
  $('paste-save').disabled = busy
  renderSearch()

  const missing = missingStep()
  $('missing').textContent = missing ?? ''
  $('missing').hidden = busy || !missing
  $('ready').hidden = busy || !!missing
  if (busy) $('delete').checked = false
  renderActivity()
  renderResult()
}

const refresh = async () => {
  const current = session
  try {
    const next = await api('GET', '/api/status')
    if (current !== session) return
    render(next)
    const log = await api('GET', '/api/log')
    if (current !== session) return
    const text = next.activity?.kind === 'search' ? log.search : log.run
    if ($('log').textContent !== text) {
      $('log').textContent = text
      $('log').scrollTop = $('log').scrollHeight
    }
    // the refusal of a command stays: only the failure of an update is over
    if (updateFailed) showMessage('')
  } catch (error) {
    if (error.status === 401 && !status) await showLogin()
    else failed(error, true)
  }
}

// the run goes on without the page: the state is asked again and again
const poll = async () => {
  if (status && !linkView.open) await refresh()
  setTimeout(poll, status?.activity ? 2000 : 5000)
}

$('search').addEventListener('click', () => command('/api/search'))
$('confirm').addEventListener('click', () =>
  command('/api/start-point/confirm', { id: status.lastSearch.search.photo.id })
)
$('reject').addEventListener('click', () => command('/api/start-point/reject'))
$('paste-form').addEventListener('submit', async event => {
  event.preventDefault()
  if (await command('/api/start-point', { url: $('paste').value })) $('paste').value = ''
})
$('stop').addEventListener('click', () => command('/api/stop'))

/* --- start, with the confirmation of the deletion --- */

// the option is off again after every start, and after a confirmation given up
const startRun = body => {
  $('delete').checked = false
  return command('/api/run', body)
}

$('start').addEventListener('click', () => {
  if ($('delete').checked) $('delete-dialog').showModal()
  else void startRun({})
})
$('delete-confirm').addEventListener('click', () => {
  $('delete-dialog').close()
  void startRun({ deleteAfterDownload: true, confirmed: true })
})
$('delete-cancel').addEventListener('click', () => $('delete-dialog').close())
// also when closed with the Esc key
$('delete-dialog').addEventListener('close', () => ($('delete').checked = false))

/* --- the Google login --- */

const linkView = { open: false, round: 0, queue: Promise.resolve() }

const linkResults = {
  linked: '',
  closed: '',
  timeout: 'Il collegamento è stato chiuso dopo 10 minuti senza comandi: ricomincia.',
  failed: 'Il browser del collegamento si è chiuso: riprova.'
}

const closeLinkView = () => {
  linkView.open = false
  linkView.round++
  $('link-view').hidden = true
  $('screen').hidden = true
  $('screen').removeAttribute('src')
  $('text').value = ''
  $('text').type = 'password'
  $('show-text').checked = false
}

// asks for each new image of the browser of the server until the login ends
const watchScreen = async round => {
  let seq = 0
  while (linkView.round === round) {
    try {
      const frame = await api('GET', `/api/link/frame?after=${seq}`)
      if (linkView.round !== round) return
      if (frame.data) {
        seq = frame.seq
        $('screen').src = `data:image/jpeg;base64,${frame.data}`
        $('screen').hidden = false
        $('link-loading').hidden = true
      }
      if (!frame.active) {
        closeLinkView()
        showMessage(linkResults[frame.result] ?? '')
        await refresh()
        return
      }
    } catch (error) {
      if (error.status === 401) return failed(error)
      await new Promise(resolve => setTimeout(resolve, 2000))
    }
  }
}

const openLinkView = () => {
  if (linkView.open) return
  linkView.open = true
  $('profile-view').hidden = true
  $('link-view').hidden = false
  $('link-loading').hidden = false
  void watchScreen(++linkView.round)
}

// one command at a time, so that they arrive in order
const sendInput = input => {
  linkView.queue = linkView.queue.then(() => api('POST', '/api/link/input', input)).catch(failed)
}

const typeText = () => {
  if ($('text').value) sendInput({ kind: 'text', text: $('text').value })
  $('text').value = ''
}

$('link').addEventListener('click', () => command('/api/link', { narrow: window.innerWidth < 700 }))
$('link-cancel').addEventListener('click', async () => {
  closeLinkView()
  await command('/api/link/cancel')
})
$('screen').addEventListener('click', event => {
  const image = event.currentTarget
  const box = image.getBoundingClientRect()
  sendInput({
    kind: 'click',
    x: ((event.clientX - box.left) * image.naturalWidth) / box.width,
    y: ((event.clientY - box.top) * image.naturalHeight) / box.height
  })
})
$('screen').addEventListener('wheel', event => {
  event.preventDefault()
  sendInput({ kind: 'scroll', dy: Math.max(-2000, Math.min(2000, event.deltaY)) })
})
$('type').addEventListener('click', typeText)
$('type-form').addEventListener('submit', event => {
  event.preventDefault()
  typeText()
  sendInput({ kind: 'key', key: 'Enter' })
})
$('text').addEventListener('keydown', event => {
  if (event.key === 'Tab' && !event.shiftKey && $('text').value) {
    event.preventDefault()
    typeText()
    sendInput({ kind: 'key', key: 'Tab' })
  } else if (event.key === 'Backspace' && !$('text').value) sendInput({ kind: 'key', key: 'Backspace' })
})
$('show-text').addEventListener('change', event => ($('text').type = event.target.checked ? 'text' : 'password'))
for (const button of document.querySelectorAll('[data-key]')) {
  button.addEventListener('click', () => sendInput({ kind: 'key', key: button.dataset.key }))
}
for (const button of document.querySelectorAll('[data-scroll]')) {
  button.addEventListener('click', () => sendInput({ kind: 'scroll', dy: Number(button.dataset.scroll) }))
}
$('back').addEventListener('click', () => sendInput({ kind: 'back' }))

void refresh().then(() => setTimeout(poll, 2000))
