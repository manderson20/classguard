import { useState, useEffect } from 'react';
import { Link, useParams, useNavigate } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import ReactMarkdown from 'react-markdown';
import api from '../../lib/api';
import { ask, tell } from '../../lib/ask';
import { useAuth } from '../../contexts/AuthContext';
import PageHeader from '../../components/page/PageHeader';

const LINK = 'inline-flex items-center text-sm font-medium text-primary-700 hover:underline pointer-coarse:min-h-11';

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
  a:    (p) => <a className="text-primary-700 hover:underline" {...p} />,
  blockquote: (p) => <blockquote className="border-l-2 border-slate-300 pl-3 text-slate-500 italic mb-3" {...p} />,
};

function ArticleEditor({ article, onClose }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [title, setTitle] = useState(article?.title || '');
  const [slug, setSlug] = useState(article?.slug || '');
  const [category, setCategory] = useState(article?.category || '');
  const [content, setContent] = useState(article?.content || '');
  const [pagePaths, setPagePaths] = useState((article?.page_paths || []).join(', '));
  const [error, setError] = useState(null);

  const save = useMutation({
    mutationFn: () => {
      const body = { title, category, content, page_paths: pagePaths.split(',').map(s => s.trim()).filter(Boolean) };
      return article
        ? api.put(`/kb/${article.id}`, body)
        : api.post('/kb', { ...body, slug });
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['kb-articles'] }); qc.invalidateQueries({ queryKey: ['kb-article'] }); onClose(); },
    onError: (err) => setError(err.message),
  });

  const del = useMutation({
    mutationFn: () => api.delete(`/kb/${article.id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['kb-articles'] }); onClose(true); },
    onError: e => tell('The article wasn\'t deleted', e.message),
  });

  return (
    <form className="card p-5 space-y-4" onSubmit={e => { e.preventDefault(); save.mutate(); }}>
      <div className="grid sm:grid-cols-2 gap-4">
        <label className="block">
          <span className="label">Title</span>
          <input className="input" value={title} onChange={e => setTitle(e.target.value)} />
        </label>
        <label className="block">
          <span className="label">Category</span>
          <input className="input" value={category} onChange={e => setCategory(e.target.value)} />
        </label>
      </div>
      {!article && (
        <label className="block">
          <span className="label">Slug (URL, lowercase-with-dashes)</span>
          <input className="input" value={slug} onChange={e => setSlug(e.target.value)} />
        </label>
      )}
      <label className="block">
        <span className="label">Linked Pages (comma-separated, e.g. /admin/backup)</span>
        <input className="input" value={pagePaths} onChange={e => setPagePaths(e.target.value)} />
      </label>
      <label className="block">
        <span className="label">Content (Markdown)</span>
        <textarea className="input font-mono" rows={16} value={content} onChange={e => setContent(e.target.value)} />
      </label>
      {error && <p className="text-sm text-red-700">{error}</p>}
      <div className="flex items-center gap-2">
        <button className="btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</button>
        <button type="button" className="btn-secondary" onClick={() => onClose()}>Cancel</button>
        {article && can('knowledge_base.delete') && (
          <button type="button" className={`${LINK} ml-auto text-red-700!`} onClick={async () => { if (await ask({ title: 'Delete this article?' })) del.mutate(); }}>
            Delete
          </button>
        )}
      </div>
    </form>
  );
}

export default function HelpCenterPage() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(false);
  const canEdit = can('knowledge_base.edit');

  const { data: articles = [] } = useQuery({ queryKey: ['kb-articles'], queryFn: () => api.get('/kb') });
  const { data: article, isError } = useQuery({
    queryKey: ['kb-article', slug],
    queryFn: () => api.get(`/kb/${slug}`),
    enabled: !!slug && slug !== 'new',
  });

  useEffect(() => { setEditing(false); }, [slug]);

  const filtered = articles.filter(a =>
    !search || a.title.toLowerCase().includes(search.toLowerCase()) || a.category.toLowerCase().includes(search.toLowerCase())
  );
  const byCategory = filtered.reduce((acc, a) => { (acc[a.category] = acc[a.category] || []).push(a); return acc; }, {});

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Help Center" actions={canEdit && !slug && <Link to="/help/new" className="btn-secondary">New Article</Link>}>
        Instructions for every page.
      </PageHeader>

      <div className="grid lg:grid-cols-[16rem_1fr] gap-6 items-start">
        {/* A phone shows the list or the guide, not one under the other. */}
        <div className={slug ? 'max-lg:hidden' : ''}>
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
        </div>

        <div className={slug ? 'min-w-0' : 'max-lg:hidden'}>
          {slug && <Link to="/help" className={`${LINK} lg:hidden mb-2`}>← All guides</Link>}
          {slug === 'new' ? (
            <ArticleEditor onClose={() => navigate('/help')} />
          ) : !slug ? (
            <div className="card p-12 text-center text-slate-500 text-sm">Select a guide from the list to read it.</div>
          ) : !article ? (
            <div className="card p-12 text-center text-slate-500 text-sm">{isError ? 'This guide couldn\'t be opened.' : 'Loading…'}</div>
          ) : editing ? (
            <ArticleEditor article={article} onClose={deleted => (deleted ? navigate('/help') : setEditing(false))} />
          ) : (
            <div className="card p-5 sm:p-6">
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
                  {canEdit && (
                    <button className={LINK} onClick={() => setEditing(true)}>Edit</button>
                  )}
                </div>
              </div>
              <div className="text-sm text-slate-500 mb-4">
                {article.category} · reviewed {new Date(article.updated_at).toLocaleDateString()}
                {article.content_version && <> · v{article.content_version}</>}
              </div>
              <ReactMarkdown components={MD_COMPONENTS}>{article.content}</ReactMarkdown>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
