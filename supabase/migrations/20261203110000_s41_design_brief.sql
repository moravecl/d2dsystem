-- S41: zadani navrhu z pruvodce (obory, uroven standardu, chytra domacnost).
--
-- Pruvodce navrhem si u projektu pamatuje, ktere obory se resi a v jakem
-- standardu. Jedno zadani na projekt, proto sloupec v tabulce projects.
-- Tvar: { "disciplines": ["power", "lighting", ...], "level": "standard",
--         "smartHome": false, "underlay": "empty" }
--
-- Bez tohoto sloupce pruvodce funguje dal, zadani si jen pamatuje prohlizec.
-- Skript jde spustit opakovane.

ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS design_brief jsonb;

COMMENT ON COLUMN public.projects.design_brief IS
  'Zadani navrhu z pruvodce: obory, uroven standardu, chytra domacnost, prace s podkladem.';

-- PostgREST si musi nacist novy sloupec.
NOTIFY pgrst, 'reload schema';
