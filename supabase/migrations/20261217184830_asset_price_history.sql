-- Fechos diários por ativo (Yahoo), para minigráficos, variações 1D/1M/1A e o
-- mapa de calor sem pedir o histórico ao Yahoo a cada página. Preenchida pela
-- app ao abrir e pelo snapshot diário. Só adições. Reverter:
--   DROP TABLE IF EXISTS public.asset_price_history;

CREATE TABLE IF NOT EXISTS public.asset_price_history (
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES public.assets(id) ON DELETE CASCADE,
  price_date date NOT NULL,
  close numeric NOT NULL CHECK (close > 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (asset_id, price_date)
);
CREATE INDEX IF NOT EXISTS asset_price_history_user_date_idx
  ON public.asset_price_history (user_id, price_date);
COMMENT ON TABLE public.asset_price_history IS
  'Fechos diários por ativo, na moeda da cotação (GBp já em GBP). Fonte: Yahoo. Usada nas tendências das tabelas e no mapa de calor.';

GRANT SELECT, INSERT, UPDATE, DELETE ON public.asset_price_history TO authenticated;
GRANT ALL ON public.asset_price_history TO service_role;
ALTER TABLE public.asset_price_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users read their own price history" ON public.asset_price_history;
CREATE POLICY "Users read their own price history" ON public.asset_price_history
  FOR SELECT TO authenticated USING ((select auth.uid()) = user_id);
DROP POLICY IF EXISTS "Users add their own price history" ON public.asset_price_history;
CREATE POLICY "Users add their own price history" ON public.asset_price_history
  FOR INSERT TO authenticated WITH CHECK (
    (select auth.uid()) = user_id
    AND EXISTS (SELECT 1 FROM public.assets a WHERE a.id = asset_id AND a.user_id = (select auth.uid()))
  );
DROP POLICY IF EXISTS "Users update their own price history" ON public.asset_price_history;
CREATE POLICY "Users update their own price history" ON public.asset_price_history
  FOR UPDATE TO authenticated USING ((select auth.uid()) = user_id)
  WITH CHECK (
    (select auth.uid()) = user_id
    AND EXISTS (SELECT 1 FROM public.assets a WHERE a.id = asset_id AND a.user_id = (select auth.uid()))
  );
DROP POLICY IF EXISTS "Users delete their own price history" ON public.asset_price_history;
CREATE POLICY "Users delete their own price history" ON public.asset_price_history
  FOR DELETE TO authenticated USING ((select auth.uid()) = user_id);
