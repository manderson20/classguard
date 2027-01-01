import KeepTime from './KeepTime';

// How long screenshots and files sent in chats are kept.
export default function EvidenceRetention() {
  return (
    <KeepTime path="evidence-retention" label="Keep Screenshots and Chat Files For" what="screenshots and chat files are"
      hint="Covers the Screenshots page and files sent in class chats. The chat messages stay.">
      <p className="text-sm text-slate-600 mt-2">
        An alert that nobody has resolved or dismissed stays, however old. Scheduled screenshot backups keep their own copies.
      </p>
    </KeepTime>
  );
}
