// Browser-storage keys used by the search page. Shared so clearAppCaches()
// can wipe them on sign-out without importing the page into a lib.

/** sessionStorage — last search results (restored on back-navigation). */
export const SEARCH_RESULTS_CACHE_KEY = 'arti-search-cache-v1';

/** localStorage — the user's recent search terms. */
export const SEARCH_RECENTS_KEY = 'arti-recent-searches';
