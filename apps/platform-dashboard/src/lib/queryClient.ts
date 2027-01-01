import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { logError } from './errors';

// Même réglage que web-manager : 30 s de fraîcheur, puis rechargement en
// arrière-plan.
export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: (err, query) => logError(err, query.queryKey) }),
  mutationCache: new MutationCache({ onError: (err) => logError(err, 'enregistrement') }),
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1 },
  },
});
