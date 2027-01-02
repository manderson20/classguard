-- ClassGuard is now ClassHawk, and ClassPulse is now WingBeat. Names that are
-- also settings stay: the API header, file names, and Zabbix's template, host
-- and dashboard, which get their new names in a later version.
CREATE FUNCTION pg_temp.new_names(words text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT replace(
    replace(
      regexp_replace(
        regexp_replace(words,
          'X-ClassGuard|ClassGuard\.(pkg|app)|/Library/ClassGuard|Name it `ClassGuard`|ClassGuard system by HTTP|ClassGuard System template|ClassGuard wall',
          E'\x01\\&', 'g'),
        E'\x01([^\x01]*?)ClassGuard', E'\\1Class\x01Guard', 'g'),
      'ClassGuard', 'ClassHawk'),
    'ClassPulse', 'WingBeat')
$$;

UPDATE kb_articles
SET title   = replace(pg_temp.new_names(title), E'\x01', ''),
    content = replace(pg_temp.new_names(content), E'\x01', '')
WHERE title ~ 'Class(Guard|Pulse)' OR content ~ 'Class(Guard|Pulse)';
