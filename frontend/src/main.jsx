import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { QueryClient, QueryClientProvider, MutationCache } from '@tanstack/react-query';
import { AuthProvider } from './contexts/AuthContext';
import { SocketProvider } from './contexts/SocketContext';
import App from './App';
import './index.css';

const queryClient = new QueryClient({
  // Someone with view-only access can still press a Save button. Not every page
  // shows its own errors, so say why nothing happened (see Layout.jsx).
  mutationCache: new MutationCache({
    onError: (err) => {
      if (err.status === 403) window.dispatchEvent(new CustomEvent('cg:denied', { detail: err.message }));
    },
  }),
  defaultOptions: {
    queries: {
      staleTime:  60_000,
      // Asking again doesn't help when the server says no or not found.
      retry:      (count, err) => count < 1 && !(err.status >= 400 && err.status < 500),
      refetchOnWindowFocus: false,
    },
  },
});

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <SocketProvider>
            <App />
          </SocketProvider>
        </AuthProvider>
      </QueryClientProvider>
    </BrowserRouter>
  </React.StrictMode>
);
