-- ============================================================
-- IASD Curicica — Tesouraria — Schema do Supabase
-- Cole este arquivo inteiro no SQL Editor do Supabase e rode.
-- ============================================================

-- Uma linha por mês (chave "AAAA-MM"). O conteúdo em "data" tem o
-- mesmo formato que o painel HTML já usava internamente (entrada,
-- saida, departments, categoriaRows, source, etc.) — isso permite
-- reaproveitar quase todo o código do painel sem reescrever.
create table if not exists monthly_data (
  month_key  text primary key,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Uma linha única (id fixo = 1) guardando a classificação de
-- categorias (Entrada / Saída / Excluir) compartilhada entre todos
-- os meses, igual à seção 3 do painel.
create table if not exists app_settings (
  id                int primary key default 1,
  category_registry jsonb not null default '{}'::jsonb,
  category_filters  jsonb not null default '{}'::jsonb,
  updated_at        timestamptz not null default now()
);
insert into app_settings (id) values (1) on conflict (id) do nothing;

-- Segurança: qualquer pessoa com o link pode LER (é assim que o
-- painel funciona no celular/notebook, sem login). Só quem tiver a
-- chave "service_role" (fica só no seu PC, dentro do vigia de pasta)
-- pode ESCREVER. Ninguém mais consegue alterar os dados.
alter table monthly_data enable row level security;
alter table app_settings  enable row level security;

drop policy if exists "public read monthly_data" on monthly_data;
create policy "public read monthly_data" on monthly_data
  for select using (true);

drop policy if exists "public read app_settings" on app_settings;
create policy "public read app_settings" on app_settings
  for select using (true);

-- Exceção: a classificação de categorias (Entrada/Saída/Excluir) PODE ser
-- alterada direto pelo painel, de qualquer dispositivo (é só uma preferência,
-- não é dado financeiro em si). Os valores em si (monthly_data) continuam
-- protegidos — só o vigia de pasta, com a chave service_role, escreve neles.
drop policy if exists "public update app_settings" on app_settings;
create policy "public update app_settings" on app_settings
  for update using (true) with check (true);

-- ============================================================
-- Atualização: percentuais de rateio por categoria (ex.: oferta de
-- pacto 60% igreja / 40% Associação). Um conjunto para as categorias
-- do resumo financeiro, outro para as categorias da Fidelidade
-- (são sistemas de código diferentes, não misturar).
-- Rode só este bloco se seu banco já foi criado antes dessa data.
-- ============================================================
alter table app_settings add column if not exists category_percentages jsonb not null default '{}'::jsonb;
alter table app_settings add column if not exists category_percentages_fidelidade jsonb not null default '{}'::jsonb;

-- ============================================================
-- Atualização (10/2026): classificação por lançamento de despesa
-- (Fixo/Parcela/Pontual/Excluir) e o cadastro "Fidelidade da Igreja"
-- (cargo/idade por pessoa). ESTE ARQUIVO AINDA ESTÁ DESATUALIZADO —
-- faltam as 3 policies restritas a "authenticated" (hoje em produção
-- o acesso exige login via Supabase Auth, não é mais leitura pública
-- como os blocos acima descrevem). Ver PROJETO-CONTEXTO.md.
-- ============================================================
alter table app_settings add column if not exists despesas_classificacao jsonb not null default '{}'::jsonb;
alter table app_settings add column if not exists fidelidade_pessoas jsonb not null default '{}'::jsonb;

-- ============================================================
-- Atualização (11/2026): percentuais de rateio nacional da OFERTA (Igreja
-- Local/AG/ARS/USeB/DSA) usados na página "Prestação de Contas", aplicados
-- sobre o total de Oferta do período selecionado.
-- ============================================================
alter table app_settings add column if not exists distribuicao_ofertas jsonb not null default '{"igrejaLocal":60,"ag":20,"ars":14,"useb":3.6,"dsa":2.4}'::jsonb;

-- ============================================================
-- Atualização (11/2026): percentuais de rateio nacional do DÍZIMO — esquema
-- DIFERENTE do de oferta acima (dízimo nunca fica com a igreja local). Usado
-- na mesma página "Prestação de Contas", com botão pra alternar entre os dois.
-- ============================================================
alter table app_settings add column if not exists distribuicao_dizimos jsonb not null default '{"campoLocal":68,"useb":10,"dsa":10,"educacaoArs":5,"ensinoSuperior":1.5,"ipae":2,"publicacoes":1,"novoTempo":2.5}'::jsonb;

-- ============================================================
-- Atualização (12/2026): upload de arquivos direto pelo painel (aba "Importar").
-- O navegador (usuário logado) passa a GRAVAR em monthly_data — antes só lia;
-- quem escrevia era o vigia de pasta, com a service key. Policies abaixo já
-- aplicadas em produção. Estado atual das policies (todas restritas a
-- "authenticated", nenhuma pública):
--   app_settings: SELECT, UPDATE   |   monthly_data: SELECT, INSERT, UPDATE
-- ============================================================
create policy "authenticated insert monthly_data" on public.monthly_data for insert to authenticated with check (true);
create policy "authenticated update monthly_data" on public.monthly_data for update to authenticated using (true) with check (true);
