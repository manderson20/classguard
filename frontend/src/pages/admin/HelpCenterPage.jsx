import { useState, useEffect } from 'react';
import { Link, useParams, useNavigate } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { ask, tell } from '../../lib/ask';
import { useAuth } from '../../contexts/AuthContext';
import PageHeader from '../../components/page/PageHeader';
import { Guide, GuideList, LINK, useGuide } from '../../components/help/Guides';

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
  const [editing, setEditing] = useState(false);
  const canEdit = can('knowledge_base.edit');

  const { data: article, isError } = useGuide(slug);

  useEffect(() => { setEditing(false); }, [slug]);

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Help Center" actions={canEdit && !slug && <Link to="/help/new" className="btn-secondary">New Article</Link>}>
        Instructions for every page.
      </PageHeader>

      <div className="grid lg:grid-cols-[16rem_1fr] gap-6 items-start">
        {/* A phone shows the list or the guide, not one under the other. */}
        <div className={slug ? 'max-lg:hidden' : ''}>
          <GuideList slug={slug} />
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
              <Guide article={article} actions={canEdit && <button className={LINK} onClick={() => setEditing(true)}>Edit</button>} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
