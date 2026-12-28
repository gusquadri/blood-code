// Eager shell modules bundled into one immutable chunk and evaluated inside one render batch.
import './batch_on.js'
import './talk.js'
import './status_pill.js'
import './menus.js'
import './comp.js'
import './snap.js'
import './comp_mic.js'
import './panel.js'
import './settings.js'
import './work.js'
import './git.js'
import './guide.js'
import './cite.js'
import './follow.js'
import './work_focus.js'
import './fleet.js'
import './chat_page.js'
import './media.js'
import './sidebar.js'
// places.js must run before edit_far.js, which wraps extra.places.
import './places.js'
import './desktop.js'
import './app_own.js'
import './ports.js'
import './ssh_ask.js'
import './edit_far.js'
import './ssh.js'
import './browser_who.js'
import './popout.js'
import './browser.js'
import './batch_off.js'
export { link } from './desktop.js'

window.__bloodLoaded = new Set([
  'talk.js', 'status_pill.js', 'menus.js', 'comp.js', 'snap.js', 'comp_mic.js',
  'panel.js', 'settings.js', 'work.js', 'git.js', 'guide.js', 'cite.js',
  'follow.js', 'work_focus.js', 'fleet.js', 'chat_page.js', 'media.js',
  'sidebar.js', 'places.js', 'desktop.js', 'app_own.js', 'ports.js',
  'ssh_ask.js', 'edit_far.js', 'ssh.js', 'browser_who.js', 'popout.js', 'browser.js',
])
