import { useQuery } from '@tanstack/react-query';
import api from './api';

// Besides Chrome, what stays open on students' computers during a lockdown test.
export const useLockdownApps = () => useQuery({ queryKey: ['lockdown-apps'], queryFn: () => api.get('/lockdown/apps') });
