-- Custom SQL migration file, put your code below! --
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE COLLATION IF NOT EXISTS sk_sk_icu (provider = icu, locale = 'sk-SK');
