/**
 * Leitor do formato Mork, usado pelo Thunderbird nos índices .msf.
 *
 * O arquivo é um diário: linhas repetidas mais adiante atualizam as
 * anteriores, então ele é lido inteiro, na ordem. Só entende o necessário
 * para listar mensagens (dicionários, linhas, tabelas e transações).
 */

const HEX = /[0-9a-fA-F]/;

class Reader {
  constructor(text) {
    this.s = text;
    this.i = 0;
    this.columns = new Map();
    this.atoms = new Map();
    /** @type {Map<string, Map<string, string>>} "escopo/id" → células */
    this.rows = new Map();
    /** @type {Map<string, { kind: string, rows: Set<string> }>} */
    this.tables = new Map();
  }

  skip() {
    for (;;) {
      while (/\s/.test(this.s[this.i] ?? '')) this.i++;
      if (this.s.startsWith('//', this.i)) {
        const end = this.s.indexOf('\n', this.i);
        this.i = end < 0 ? this.s.length : end + 1;
      } else return this.s[this.i];
    }
  }

  fail(expected) {
    throw new Error(`Índice do Thunderbird inesperado na posição ${this.i} (esperava ${expected}).`);
  }

  take(ch) {
    if (this.skip() !== ch) this.fail(ch);
    this.i++;
  }

  hex() {
    const from = this.i;
    while (HEX.test(this.s[this.i] ?? '')) this.i++;
    if (from === this.i) this.fail('hexadecimal');
    return this.s.slice(from, this.i).toUpperCase();
  }

  /** Valor literal até ")". Os bytes escapados são UTF-8. */
  literal() {
    let out = '';
    for (;;) {
      const c = this.s[this.i];
      if (c === undefined) this.fail(')');
      if (c === ')') break;
      if (c === '\\') {
        // "\" no fim da linha só continua o valor na linha seguinte
        if (this.s[this.i + 1] === '\r') this.i += this.s[this.i + 2] === '\n' ? 3 : 2;
        else if (this.s[this.i + 1] === '\n') this.i += 2;
        else { out += this.s[this.i + 1] ?? ''; this.i += 2; }
      } else if (c === '$') {
        out += String.fromCharCode(parseInt(this.s.slice(this.i + 1, this.i + 3), 16));
        this.i += 3;
      } else { out += c; this.i++; }
    }
    return Buffer.from(out, 'latin1').toString('utf-8');
  }

  dict() {
    this.take('<');
    let target = this.atoms;
    for (;;) {
      const c = this.skip();
      if (c === '>') { this.i++; return; }
      if (c === '<') { // <(a=c)>: as próximas entradas são nomes de coluna
        const end = this.s.indexOf('>', this.i);
        if (end < 0) this.fail('>');
        if (/\(\s*a\s*=\s*c\s*\)/.test(this.s.slice(this.i, end))) target = this.columns;
        this.i = end + 1;
        continue;
      }
      this.take('(');
      const id = this.hex();
      this.take('=');
      target.set(id, this.literal());
      this.take(')');
    }
  }

  /** id[:escopo] → "escopo/id" */
  oid(scope) {
    this.skip();
    const id = this.hex();
    if (this.s[this.i] === ':') {
      this.i++;
      if (this.s[this.i] === '^') { this.i++; scope = this.columns.get(this.hex()); }
      else {
        const from = this.i;
        while (/[\w:]/.test(this.s[this.i] ?? '')) this.i++;
        scope = this.s.slice(from, this.i);
        scope = this.columns.get(scope.toUpperCase()) ?? scope;
      }
    }
    return { key: `${scope}/${id}`, scope };
  }

  cell(row) {
    this.take('(');
    let column;
    if (this.s[this.i] === '^') { this.i++; column = this.columns.get(this.hex()); }
    else {
      const from = this.i;
      while (!/[=^)]/.test(this.s[this.i] ?? ')')) this.i++;
      column = this.s.slice(from, this.i);
    }
    let value = '';
    if (this.s[this.i] === '^') {
      this.i++;
      const id = this.hex();
      // "^97:c" aponta para o dicionário de colunas
      const fromColumns = this.s.startsWith(':c', this.i);
      if (this.s[this.i] === ':') while (this.s[this.i] !== ')' && this.i < this.s.length) this.i++;
      value = (fromColumns ? this.columns : this.atoms).get(id) ?? '';
    } else if (this.s[this.i] === '=') { this.i++; value = this.literal(); }
    this.take(')');
    row?.set(column, value);
  }

  row(scope) {
    this.take('[');
    const reset = this.skip() === '-';
    if (reset) this.i++;
    const { key } = this.oid(scope);
    if (reset || !this.rows.has(key)) this.rows.set(key, new Map());
    const row = this.rows.get(key);
    for (;;) {
      const c = this.skip();
      if (c === ']') { this.i++; return key; }
      if (c === '[') this.meta(']');
      else if (c === '-') this.i++;
      else this.cell(row);
    }
  }

  /** Trecho de metadados {...} ou [...]; devolve suas células. */
  meta(close) {
    this.i++;
    const cells = new Map();
    for (;;) {
      const c = this.skip();
      if (c === undefined) this.fail(close);
      if (c === close) { this.i++; return cells; }
      if (c === '(') this.cell(cells);
      else if (c === '[') this.row('');
      else this.i++;
    }
  }

  table() {
    this.take('{');
    const reset = this.skip() === '-';
    if (reset) this.i++;
    const { key, scope } = this.oid('');
    if (reset || !this.tables.has(key)) this.tables.set(key, { kind: '', rows: new Set() });
    const table = this.tables.get(key);
    for (;;) {
      let c = this.skip();
      if (c === '}') { this.i++; return; }
      if (c === '{') { table.kind = this.meta('}').get('k') ?? table.kind; continue; }
      const cut = c === '-';
      if (cut) { this.i++; c = this.skip(); }
      const row = c === '[' ? this.row(scope) : this.oid(scope).key;
      if (cut) table.rows.delete(row);
      else table.rows.add(row);
      if (this.s[this.i] === '!') { // posição da linha na tabela: não interessa
        this.i++;
        this.hex();
      }
    }
  }

  /** Transação: "@$${id{@ ... @$$}id}@". Sem o fim, a gravação não terminou. */
  group() {
    const open = /@\$\$\{([0-9a-fA-F]+)\{@/y;
    open.lastIndex = this.i;
    const m = open.exec(this.s);
    if (!m) {
      const close = /@\$\$\}[^@]*@/y;
      close.lastIndex = this.i;
      if (!close.test(this.s)) this.fail('transação');
      this.i = close.lastIndex;
      return true;
    }
    const committed = this.s.indexOf(`@$$}${m[1]}}@`, open.lastIndex);
    const aborted = this.s.indexOf('@$$}~', open.lastIndex);
    if (aborted >= 0 && (committed < 0 || aborted < committed)) {
      this.i = this.s.indexOf('@', aborted + 1) + 1;
      return this.i > 0;
    }
    if (committed < 0) return false;
    this.i = open.lastIndex;
    return true;
  }

  read() {
    for (;;) {
      const c = this.skip();
      if (c === undefined) return this;
      if (c === '<') this.dict();
      else if (c === '{') this.table();
      else if (c === '[') this.row('');
      else if (c === '@') { if (!this.group()) return this; }
      else this.fail('dicionário, tabela ou linha');
    }
  }
}

/**
 * @param {Buffer} buffer - conteúdo do .msf
 * @returns {{ rows: Map<string, Map<string, string>>, tables: Map<string, { kind: string, rows: Set<string> }>, columns: Map<string, string> }}
 */
export function parseMork(buffer) {
  const text = buffer.toString('latin1');
  if (!text.startsWith('// <!-- <mdb:mork:z')) throw new Error('O arquivo não é um índice do Thunderbird.');
  return new Reader(text).read();
}
