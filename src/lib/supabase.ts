import { createClient } from '@supabase/supabase-js';
import { createDedupingFetch } from './dedupeFetch';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  // Stejna soubezna cteni se odeslou jen jednou (viz dedupeFetch).
  global: { fetch: createDedupingFetch((input, init) => fetch(input, init)) },
});
