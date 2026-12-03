/**
 * Tiny regex-based highlighters that reproduce the code colors used in the
 * designs (keys #FFB46E, strings #E8D5B5, punctuation/comments dimmed,
 * ${VARS} in accent). Token classes are styled inside CodeBlock.astro.
 */

export type HighlightLang = 'yaml' | 'env' | 'shell' | 'text';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function yamlValue(rest: string): string {
  let out = esc(rest);
  // quoted strings (single pass; display quotes as entities so no later
  // replacement can collide with the span's own attribute quotes)
  out = out.replace(/"([^"]*)"/g, '<span class="str">&quot;$1&quot;</span>');
  // ${VARS}
  out = out.replace(/\$\{([A-Z0-9_]+)(:-[^}]*)?\}/g, '<span class="a">${$1$2}</span>');
  return out;
}

export function highlightYaml(src: string): string {
  return src
    .split('\n')
    .map((line) => {
      const comment = line.match(/^(\s*)#(.*)$/);
      if (comment) return `${comment[1]}<span class="c">#${esc(comment[2])}</span>`;
      const kv = line.match(/^(\s*)(- )?([\w.-]+):(.*)$/);
      if (kv) {
        const [, pre, dash, key, rest] = kv;
        const d = dash ? '<span class="p">- </span>' : '';
        return `${pre}${d}<span class="k">${esc(key)}</span><span class="p">:</span>${yamlValue(rest ?? '')}`;
      }
      const li = line.match(/^(\s*)- (.*)$/);
      if (li) return `${li[1]}<span class="p">- </span>${yamlValue(li[2])}`;
      return yamlValue(line);
    })
    .join('\n');
}

export function highlightEnv(src: string): string {
  return src
    .split('\n')
    .map((line) => {
      const comment = line.match(/^(\s*)#(.*)$/);
      if (comment) return `${comment[1]}<span class="cg">#${esc(comment[2])}</span>`;
      const kv = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (kv)
        return `<span class="k">${kv[1]}</span><span class="p">=</span>${esc(kv[2])}`;
      return esc(line);
    })
    .join('\n');
}

export function highlightShell(src: string): string {
  return src
    .split('\n')
    .map((line) => {
      const cmd = line.match(/^\$ (.*)$/);
      if (cmd) {
        let body = esc(cmd[1]);
        body = body.replace(/ (&amp;&amp;|\|\|?) /g, ' <span class="p">$1</span> ');
        body = body.replace(/( )(\\)$/g, '$1<span class="p">\\</span>');
        return `<span class="p">$</span> ${body}`;
      }
      return `<span class="out">${esc(line)}</span>`;
    })
    .join('\n');
}

export function highlight(src: string, lang: HighlightLang): string {
  switch (lang) {
    case 'yaml':
      return highlightYaml(src);
    case 'env':
      return highlightEnv(src);
    case 'shell':
      return highlightShell(src);
    default:
      return esc(src);
  }
}
