import { createClient } from '@supabase/supabase-js';
import { sanitizeErr } from '../../../lib/sanitize-error';
import { requireSignedIn, isAdminRole, guardFail } from '../../../lib/route-guards';
// Closed 5 Dec 2026 (Max: "Yes, close them now") — a signed-in person may translate text; anything that reads or writes a
// table (fetch_untranslated, batch_translate with table + column) is for an admin, and only on the tables + columns the Translation
// panel uses (no other table or column name is accepted).
var TRANSLATE_COLUMNS = {
  treasury: ['description', 'description_en'],
  warehouse_expenses: ['description', 'description_en'],
  invoices: ['customer_name', 'customer_name_en'],
  checks: ['customer_name', 'customer_name_en'],
  debts: ['customer_name', 'customer_name_en'],
  invoice_items: ['description', 'description_en'],
  customers: ['name', 'name_en'],
  inventory: ['description', 'description_en']
};
function translateColumnsOk(table, arCol, enCol) {
  var pair = Object.prototype.hasOwnProperty.call(TRANSLATE_COLUMNS, table) ? TRANSLATE_COLUMNS[table] : null;
  return !!pair && arCol === pair[0] && (enCol === undefined || enCol === pair[1]);
}

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
);

export async function POST(request) {
  var who = await requireSignedIn(request);
  if (who.error) { return guardFail(who); }
  try {
    const body = await request.json();
    const { texts, table, column, action } = body;
    var touchesTable = action === 'fetch_untranslated' || !!table || !!column;
    if (touchesTable && !isAdminRole(who.role)) { return Response.json({ error: 'Translating saved records is for an admin.' }, { status: 403 }); }
    if (action === 'fetch_untranslated' && !translateColumnsOk(table, body.arCol || 'description', body.enCol || 'description_en')) { return Response.json({ error: 'That table or column cannot be translated here.' }, { status: 400 }); }
    if (action === 'batch_translate' && (table || column) && !translateColumnsOk(table, column)) { return Response.json({ error: 'That table or column cannot be translated here.' }, { status: 400 }); }
    // direction: 'ar_to_en' (default, backward compat) | 'en_to_ar'
    var direction = body.direction === 'en_to_ar' ? 'en_to_ar' : 'ar_to_en';

    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) return Response.json({ error: 'ANTHROPIC_API_KEY not set' }, { status: 500 });

    // ACTION: batch_translate — translate array of texts and update DB
    if (action === 'batch_translate') {
      if (!texts || !Array.isArray(texts) || texts.length === 0) {
        return Response.json({ error: 'No texts provided' }, { status: 400 });
      }

      // 1. Check cache for already-translated texts
      const uniqueTexts = [...new Set(texts.map(t => t.text).filter(Boolean))];
      const cached = {};

      // Fetch cached translations in batches of 50. Cache is keyed by source_text +
      // source_lang + target_lang, so we scope the lookup to the requested direction.
      var srcLang = direction === 'en_to_ar' ? 'en' : 'ar';
      var tgtLang = direction === 'en_to_ar' ? 'ar' : 'en';
      for (let i = 0; i < uniqueTexts.length; i += 50) {
        const batch = uniqueTexts.slice(i, i + 50);
        const { data: cacheHits } = await supabase
          .from('translation_cache')
          .select('source_text, translated_text')
          .in('source_text', batch)
          .eq('source_lang', srcLang)
          .eq('target_lang', tgtLang);
        (cacheHits || []).forEach(h => { cached[h.source_text] = h.translated_text; });
      }

      // 2. Find texts that need translation. For ar_to_en only Arabic-containing
      // strings qualify; for en_to_ar only non-Arabic strings qualify.
      const needTranslation = uniqueTexts.filter(t => {
        if (cached[t]) return false;
        const hasArabic = /[\u0600-\u06FF]/.test(t);
        return direction === 'en_to_ar' ? !hasArabic : hasArabic;
      });

      // 3. Batch translate with Anthropic (chunks of 30 for reliability)
      const newTranslations = {};
      var systemPrompt = direction === 'en_to_ar'
        ? 'You are a professional English-to-Arabic translator for a business context (trading company in Egypt dealing with textiles, leather, chemicals, shipping). RULES: Translate each numbered line from English to Arabic (Egyptian/MSA business register). For person names: use common Arabic spellings. For business terms: use standard Arabic business terminology. Keep translations concise. Return ONLY translations, one per line, numbered to match input. If text is already Arabic or just numbers, return as-is. Format: 1. الترجمة العربية (one per line).'
        : 'You are a professional Arabic-to-English translator for a business context (trading company in Egypt dealing with textiles, leather, chemicals, shipping). RULES: Translate each numbered line from Arabic to English. For person names: use common English spellings. For business terms: use standard business English. For descriptions: keep it concise and clear. Return ONLY translations, one per line, numbered to match input. If text is already English or just numbers, return as-is. Format: 1. English translation (one per line).';
      for (let i = 0; i < needTranslation.length; i += 30) {
        const chunk = needTranslation.slice(i, i + 30);
        var numbered = chunk.map(function(t, idx) { return (idx + 1) + '. ' + t; }).join('\n');

        try {
          const response = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-api-key': apiKey,
              'anthropic-version': '2023-06-01',
            },
            body: JSON.stringify({
              model: 'claude-sonnet-4-6',
              max_tokens: 4000,
              system: systemPrompt,
              messages: [{ role: 'user', content: 'Translate these ' + chunk.length + ' items:\n\n' + numbered }],
            }),
          });

          if (response.ok) {
            const data = await response.json();
            const result = data.content?.[0]?.text || '';
            
            // Parse numbered results
            const lines = result.split('\n').filter(l => l.trim());
            lines.forEach(line => {
              const match = line.match(/^(\d+)\.\s*(.+)$/);
              if (match) {
                const idx = parseInt(match[1]) - 1;
                if (idx >= 0 && idx < chunk.length) {
                  newTranslations[chunk[idx]] = match[2].trim();
                }
              }
            });
          }
        } catch (err) {
          console.error('Translation API error:', err);
        }
      }

      // 4. Save new translations to cache (keyed by direction)
      const cacheInserts = Object.entries(newTranslations).map(([source, translated]) => ({
        source_text: source,
        translated_text: translated,
        source_lang: srcLang,
        target_lang: tgtLang,
      }));
      
      if (cacheInserts.length > 0) {
        // Insert in batches, ignore conflicts
        for (let i = 0; i < cacheInserts.length; i += 50) {
          await supabase.from('translation_cache').upsert(
            cacheInserts.slice(i, i + 50),
            { onConflict: 'source_text,source_lang,target_lang', ignoreDuplicates: true }
          );
        }
      }

      // 5. Merge cached + new translations
      const allTranslations = { ...cached, ...newTranslations };

      // 6. If table and column specified, update database records
      if (table && column) {
        const enColumn = column + '_en';
        let updated = 0;
        for (const item of texts) {
          const translation = allTranslations[item.text];
          if (translation && item.id) {
            try {
              await supabase.from(table).update({ [enColumn]: translation }).eq('id', item.id);
              updated++;
            } catch (e) { /* skip individual errors */ }
          }
        }
        return Response.json({
          success: true,
          total: texts.length,
          cached: Object.keys(cached).length,
          translated: Object.keys(newTranslations).length,
          updated,
          translations: allTranslations,
        });
      }

      return Response.json({
        success: true,
        total: uniqueTexts.length,
        cached: Object.keys(cached).length,
        translated: Object.keys(newTranslations).length,
        translations: allTranslations,
      });
    }

    // ACTION: get_stats — return translation progress stats
    if (action === 'get_stats') {
      const stats = {};
      const tables = [
        { table: 'treasury', arCol: 'description', enCol: 'description_en' },
        { table: 'warehouse_expenses', arCol: 'description', enCol: 'description_en' },
        { table: 'invoices', arCol: 'customer_name', enCol: 'customer_name_en' },
        { table: 'checks', arCol: 'customer_name', enCol: 'customer_name_en' },
        { table: 'debts', arCol: 'customer_name', enCol: 'customer_name_en' },
        { table: 'invoice_items', arCol: 'description', enCol: 'description_en' },
        { table: 'customers', arCol: 'name', enCol: 'name_en' },
      ];

      for (const t of tables) {
        try {
          const { count: total } = await supabase.from(t.table).select('id', { count: 'exact', head: true });
          const { count: translated } = await supabase.from(t.table).select('id', { count: 'exact', head: true }).neq(t.enCol, '').not(t.enCol, 'is', null);
          stats[t.table] = { total: total || 0, translated: translated || 0, arCol: t.arCol, enCol: t.enCol };
        } catch (e) {
          stats[t.table] = { total: 0, translated: 0, error: e.message, arCol: t.arCol, enCol: t.enCol };
        }
      }

      const { count: cacheCount } = await supabase.from('translation_cache').select('id', { count: 'exact', head: true });
      stats._cache = { total: cacheCount || 0 };

      return Response.json({ stats });
    }

    // ACTION: fetch_untranslated — get records that need translation
    if (action === 'fetch_untranslated') {
      if (!table) return Response.json({ error: 'table required' }, { status: 400 });
      
      const arCol = body.arCol || 'description';
      const enCol = body.enCol || 'description_en';
      const limit = Math.min(Math.max(parseInt(body.limit, 10) || 100, 1), 500);

      const { data, error } = await supabase
        .from(table)
        .select('id, ' + arCol)
        .or(enCol + '.is.null,' + enCol + '.eq.')
        .not(arCol, 'is', null)
        .neq(arCol, '')
        .limit(limit);

      if (error) return Response.json({ error: sanitizeErr(error) }, { status: 500 });

      return Response.json({
        records: (data || []).map(r => ({ id: r.id, text: r[arCol] })),
        count: (data || []).length,
      });
    }

    return Response.json({ error: 'Unknown action. Use: batch_translate, get_stats, fetch_untranslated' }, { status: 400 });
  } catch (err) {
    return Response.json({ error: sanitizeErr(err) }, { status: 500 });
  }
}
