// How to get into a lesson with a code: one without a class, or a device that the
// lesson doesn't open on by itself.
export default function JoinCode({ code, dark }) {
  const [small, big] = dark ? ['text-primary-100', 'text-white'] : ['text-slate-600', 'text-slate-900'];
  return (
    <div>
      <p className={`text-sm ${small}`}>Go to <strong>{window.location.host}/pulse</strong> and type</p>
      <p className={`font-mono font-black text-4xl tracking-[0.3em] ${big}`}>{code?.toUpperCase()}</p>
    </div>
  );
}
