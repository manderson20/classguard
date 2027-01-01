// The words on the lock screen, the same as in the Mac app (GateView.swift).
export const lockText = (lock) => ({
  title:  `${lock?.lockedBy || 'Your teacher'} has locked your screen`,
  why:    lock?.message || 'Please look up and give them your attention.',
  ending: 'It unlocks by itself when your teacher is ready. Your work is still open.',
});
