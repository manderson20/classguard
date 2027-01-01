import { NavLink, useNavigate } from 'react-router';
import { useAuth } from '../../contexts/AuthContext';
import { PAGE_ACCESS, hasAccess } from '../../lib/access';

// The side menu of a page with more than five parts, each with its own address.
// groups: [[heading, [[address, label], …]], …]. Parts someone may not open are
// left out. On a phone it is a list to pick from.
export default function SideMenu({ label, groups, current, children }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const shown = groups
    .map(([heading, pages]) => [heading, pages.filter(([to]) => hasAccess(user, PAGE_ACCESS[to]))])
    .filter(([, pages]) => pages.length);
  return (
    <div className="flex flex-col md:flex-row gap-5 md:gap-8 md:border-t border-slate-200 md:pt-6">
      <select aria-label={label} className="input md:hidden" value={current} onChange={e => navigate(e.target.value)}>
        {shown.map(([heading, pages]) => (
          <optgroup key={heading} label={heading}>
            {pages.map(([to, text]) => <option key={to} value={to}>{text}</option>)}
          </optgroup>
        ))}
      </select>
      <nav aria-label={label} className="hidden md:flex w-44 lg:w-48 flex-shrink-0 flex-col gap-4">
        {shown.map(([heading, pages]) => (
          <div key={heading}>
            <div className="text-xs font-semibold text-slate-500 px-3 mb-1">{heading}</div>
            {pages.map(([to, text]) => (
              <NavLink key={to} to={to} end
                className={({ isActive }) => `block px-3 py-2 rounded-lg text-sm font-medium transition-colors
                  ${isActive ? 'bg-primary-100 text-primary-800' : 'text-slate-700 hover:bg-slate-200/60'}`}>
                {text}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  );
}
