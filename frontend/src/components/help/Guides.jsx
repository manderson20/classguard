import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import ReactMarkdown from 'react-markdown';
import api from '../../lib/api';

// The list of guides and one guide, for the Help Center page and the help panel.

export const LINK = 'inline-flex items-center text-sm font-medium text-primary-700 hover:underline pointer-coarse:min-h-11';

const MD_COMPONENTS = {
  h1: (p) => <h1 className="text-xl font-bold text-slate-900 mt-4 mb-2" {...p} />,
  h2: (p) => <h2 className="text-lg font-semibold text-slate-900 mt-4 mb-2" {...p} />,
  h3: (p) => <h3 className="text-base font-semibold text-slate-800 mt-3 mb-1.5" {...p} />,
  p:  (p) => <p className="text-sm text-slate-700 mb-3 leading-relaxed" {...p} />,
  ul: (p) => <ul className="text-sm text-slate-700 mb-3 list-disc pl-5 space-y-1" {...p} />,
  ol: (p) => <ol className="text-sm text-slate-700 mb-3 list-decimal pl-5 space-y-1" {...p} />,
  li: (p) => <li {...p} />,
  strong: (p) => <strong className="font-semibold text-slate-900" {...p} />,
  code: (p) => <code className="bg-slate-100 text-slate-800 rounded px-1 py-0.5 text-xs font-mono" {...p} />,
  pre:  (p) => <pre className="bg-slate-900 text-slate-100 rounded p-3 text-xs overflow-x-auto mb-3" {...p} />,
  // Other websites open in their own tab, so the page someone is working on stays.
  a:    (p) => <a className="text-primary-700 hover:underline" {...(/^https?:/.test(p.href) && { target: '_blank', rel: 'noreferrer' })} {...p} />,
  blockquote: (p) => <blockquote className="border-l-2 border-slate-300 pl-3 text-slate-500 italic mb-3" {...p} />,
};

export const useGuide = slug => useQuery({
  queryKey: ['kb-article', slug],
  queryFn: () => api.get(`/kb/${slug}`),
  enabled: !!slug && slug !== 'new',
});

export function GuideList({ slug }) {
  const [search, setSearch] = useState('');
  const { data: articles = [] } = useQuery({ queryKey: ['kb-articles'], queryFn: () => api.get('/kb') });

  const filtered = articles.filter(a =>
    !search || a.title.toLowerCase().includes(search.toLowerCase()) || a.category.toLowerCase().includes(search.toLowerCase())
  );
  const byCategory = filtered.reduce((acc, a) => { (acc[a.category] = acc[a.category] || []).push(a); return acc; }, {});

  return (
    <>
      <input type="search" className="input mb-4" placeholder="Search guides…" aria-label="Search guides" value={search} onChange={e => setSearch(e.target.value)} />
      <div className="space-y-4">
        {Object.entries(byCategory).map(([cat, items]) => (
          <div key={cat}>
            <div className="label">{cat}</div>
            <div className="space-y-0.5">
              {items.map(a => (
                <Link
                  key={a.id}
                  to={`/help/${a.slug}`}
                  aria-current={slug === a.slug ? 'page' : undefined}
                  className={`block text-sm px-3 py-1.5 pointer-coarse:py-3 rounded-lg ${slug === a.slug ? 'bg-primary-50 text-primary-700 font-semibold' : 'text-slate-700 hover:bg-slate-200/60'}`}
                >
                  {a.title}
                </Link>
              ))}
            </div>
          </div>
        ))}
        {!filtered.length && <p className="text-sm text-slate-500">No guides found.</p>}
      </div>
    </>
  );
}

// actions: more links beside the title.
export function Guide({ article, actions }) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4 mb-1">
        <h2 className="text-xl font-bold text-slate-900">{article.title}</h2>
        <div className="flex items-center gap-3">
          {article.wiki_url && (
            <a
              href={article.wiki_url}
              target="_blank"
              rel="noreferrer"
              className={LINK}
              title="Open this guide on the public wiki"
            >
              View on wiki ↗
            </a>
          )}
          {actions}
        </div>
      </div>
      <div className="text-sm text-slate-500 mb-4">
        {article.category} · reviewed {new Date(article.updated_at).toLocaleDateString()}
        {article.content_version && <> · v{article.content_version}</>}
      </div>
      <ReactMarkdown components={MD_COMPONENTS}>{article.content}</ReactMarkdown>
    </>
  );
}
