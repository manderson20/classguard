import { Link } from 'react-router';

export default function NoAccess() {
  return (
    <div className="p-6 max-w-lg mx-auto mt-16 text-center">
      <h1 className="text-xl font-bold text-slate-900">You don't have access to this page</h1>
      <p className="text-sm text-slate-600 mt-2">
        None of your roles include it. If you need it, ask a super admin to add the permission to one of your roles.
      </p>
      <Link to="/" className="btn-primary inline-flex mt-5">Go to Your Start Page</Link>
    </div>
  );
}
