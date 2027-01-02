// Whether this computer is the school's. Staff can sign in to Chrome with their school
// account on a computer of their own, and policies for staff leave those alone.
//   Chromebook   Chrome only gives its Google Admin ID on a managed one (deviceId.js)
//   Mac or PC    the school's device management sets schoolDevice for the computer
// Not known means no.
import { deviceId } from './deviceId.js';

export async function isSchoolDevice() {
  const { schoolDevice } = await chrome.storage.managed.get('schoolDevice').catch(() => ({}));
  return schoolDevice === true || !!await deviceId();
}
