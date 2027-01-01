import { useQuery } from '@tanstack/react-query';
import api from './api';

// Where Help goes from a page. The API orders matches most specific first
// (exact address, then longest prefix), so the first one is the right one even
// when a broader article also matches.
export default function useHelpArticle(pathname) {
  const { data: [article] = [] } = useQuery({
    queryKey: ['kb-for-page', pathname],
    queryFn: () => api.get(`/kb/for-page?path=${encodeURIComponent(pathname)}`),
    staleTime: 60_000,
  });
  return article ? { to: `/help/${article.slug}`, label: article.title } : { to: '/help', label: 'Help Center' };
}
