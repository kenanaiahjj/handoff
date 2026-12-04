-- Readable review links: /review/<handoff-name>-<code>. The code is a short random secret (12 letters
-- and digits, about 71 bits) that the address carries instead of review_share_id; review_share_id stays
-- the internal key for access cookies, invites and the review API. It changes whenever the share id does.
alter table public.handoff add column if not exists review_link_code text;

update public.handoff
set review_link_code = substr(
  regexp_replace(encode(decode(md5(gen_random_uuid()::text || gen_random_uuid()::text), 'hex'), 'base64'), '[^A-Za-z0-9]', '', 'g'),
  1, 12)
where review_share_id is not null and review_link_code is null;

create unique index if not exists handoff_review_link_code_unique on public.handoff (review_link_code) where review_link_code is not null;
