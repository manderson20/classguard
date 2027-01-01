// ClassGuard's own "Are you sure?" window, shown by components/page/AskWindow.
//   if (!await ask({ title: 'Delete this subnet?', text: '…', action: 'Delete' })) return;
// For something that deletes or cuts people off, leave danger on. tell() shows a
// message with only an OK button.
let show = null;

export function onAsk(handler) {
  show = handler;
  return () => { show = null; };
}

export function ask({ title, text, action = 'Delete', danger = true }) {
  return new Promise(resolve => show({ title, text, action, danger, resolve }));
}

export function tell(title, text) {
  return new Promise(resolve => show({ title, text, action: 'OK', only: true, resolve }));
}
