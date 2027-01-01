// The row that stands in for a table's lines while it loads or has none.
export default function EmptyRow({ loading, columns, children }) {
  return <tr><td colSpan={columns} className="py-8! text-center! text-slate-500">{loading ? 'Loading…' : children}</td></tr>;
}
