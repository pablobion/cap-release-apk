import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as p from '@clack/prompts';
import { ensureGitignore } from './utils.js';

const DEFAULT_STORE_FILE = 'android-keystore/release.jks';
const DEFAULT_ALIAS = 'release';
const DEFAULT_DNAME = 'CN=CapReleaseAPK, OU=Mobile, O=App, C=BR';
const DEFAULT_VALIDITY = '10000';

function isCancel(value) {
  return p.isCancel(value);
}

/** Sobe a partir de startDir procurando project.godot. */
export function findGodotRoot(startDir = process.cwd()) {
  let dir = path.resolve(startDir);
  while (true) {
    if (fs.existsSync(path.join(dir, 'project.godot'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

async function askPassword(message, { confirm = true } = {}) {
  for (;;) {
    const v = await p.password({
      message,
      validate: (val) => (!val || val.length < 6 ? 'Senha deve ter pelo menos 6 caracteres' : undefined),
    });
    if (isCancel(v)) return null;
    if (!confirm) return v;
    const c = await p.password({ message: 'Confirme a senha:' });
    if (isCancel(c)) return null;
    if (v === c) return v;
    p.log.error('Senhas não coincidem. Tente novamente.');
  }
}

function keytoolCheck(storeAbs, alias, storePassword) {
  return spawnSync(
    'keytool',
    ['-list', '-keystore', storeAbs, '-alias', alias, '-storepass', storePassword],
    { stdio: 'pipe', encoding: 'utf8' },
  );
}

function keytoolGenerate(storeAbs, alias, storePassword, keyPassword, dname, validity) {
  return spawnSync(
    'keytool',
    [
      '-genkeypair', '-v',
      '-keystore', storeAbs,
      '-alias', alias,
      '-keyalg', 'RSA',
      '-keysize', '2048',
      '-validity', validity,
      '-storepass', storePassword,
      '-keypass', keyPassword,
      '-dname', dname,
    ],
    { stdio: 'pipe', encoding: 'utf8' },
  );
}

function godotString(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/**
 * Grava keystore/release, keystore/release_user e keystore/release_password
 * no preset Android de export_presets.cfg. Retorna 'updated' ou 'missing'.
 */
export function updateExportPresets(presetsPath, values) {
  if (!fs.existsSync(presetsPath)) return 'missing';
  const raw = fs.readFileSync(presetsPath, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.split(/\r?\n/);
  const headerRe = /^\s*\[(.+)\]\s*$/;

  // Descobre o índice do primeiro preset com platform="Android"
  let presetIndex = null;
  let section = null;
  for (const line of lines) {
    const m = line.match(headerRe);
    if (m) {
      section = m[1];
      continue;
    }
    const pm = section && section.match(/^preset\.(\d+)$/);
    if (pm && /^\s*platform\s*=\s*"Android"\s*$/.test(line)) {
      presetIndex = pm[1];
      break;
    }
  }
  if (presetIndex === null) return 'missing';

  const optionsSection = `preset.${presetIndex}.options`;
  const entries = Object.entries(values).map(([k, v]) => `${k}=${godotString(v)}`);

  // Localiza a seção de opções desse preset
  let start = -1;
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(headerRe);
    if (!m) continue;
    if (start === -1 && m[1] === optionsSection) {
      start = i;
    } else if (start !== -1) {
      end = i;
      break;
    }
  }

  if (start === -1) {
    // Seção não existe: acrescenta ao final do arquivo
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    lines.push('', `[${optionsSection}]`, ...entries);
  } else {
    for (const entry of entries) {
      const key = entry.slice(0, entry.indexOf('='));
      let found = false;
      for (let i = start + 1; i < end; i++) {
        if (lines[i].trim().startsWith(key + '=')) {
          lines[i] = entry;
          found = true;
          break;
        }
      }
      if (!found) {
        // insere após a última linha não vazia da seção
        let insertAt = start + 1;
        for (let i = start + 1; i < end; i++) if (lines[i].trim()) insertAt = i + 1;
        lines.splice(insertAt, 0, entry);
        end++;
      }
    }
  }

  fs.writeFileSync(presetsPath, lines.join(eol).replace(/\s*$/, eol), 'utf8');
  return 'updated';
}

/** Fluxo Godot do init. Chamado por init() depois da escolha do tipo de projeto. */
export async function initGodot(opts = {}) {
  const projectRoot = findGodotRoot(process.cwd());
  if (!projectRoot) {
    p.log.error('project.godot não encontrado. Rode o comando dentro de um projeto Godot (ou em uma subpasta dele).');
    p.outro('Init cancelado.');
    process.exitCode = 1;
    return;
  }
  p.log.info(`Projeto Godot: ${projectRoot}`);

  const isYes = Boolean(opts.yes);
  const env = process.env;
  const pick = (cli, envName) => cli || (isYes ? env[envName] : undefined);

  // 1. storeFile
  let storeFile = pick(opts.storeFile, 'CAP_APK_STORE_FILE') || DEFAULT_STORE_FILE;
  if (!isYes && !opts.storeFile) {
    const v = await p.text({
      message: 'Caminho do keystore (relativo à raiz do projeto Godot):',
      placeholder: DEFAULT_STORE_FILE,
      initialValue: DEFAULT_STORE_FILE,
      validate: (val) => (!val || !val.trim() ? 'Informe o caminho' : undefined),
    });
    if (isCancel(v)) { p.cancel('Operação cancelada.'); return; }
    storeFile = v.trim() || DEFAULT_STORE_FILE;
  }
  const storeAbs = path.isAbsolute(storeFile) ? path.normalize(storeFile) : path.normalize(path.join(projectRoot, storeFile));
  const storeExists = fs.existsSync(storeAbs);

  // 2. keyAlias
  let keyAlias = pick(opts.keyAlias, 'CAP_APK_KEY_ALIAS');
  if (!keyAlias) {
    if (isYes) keyAlias = DEFAULT_ALIAS;
    else {
      const v = await p.text({
        message: 'Alias da chave (keyAlias):',
        placeholder: DEFAULT_ALIAS,
        initialValue: DEFAULT_ALIAS,
        validate: (val) => (!val || !val.trim() ? 'Informe o alias' : undefined),
      });
      if (isCancel(v)) { p.cancel('Operação cancelada.'); return; }
      keyAlias = v.trim() || DEFAULT_ALIAS;
    }
  }

  // 3. storePassword (com confirmação só ao criar um keystore novo)
  let storePassword = pick(opts.storePassword, 'CAP_APK_STORE_PASSWORD');
  if (!storePassword) {
    if (isYes) {
      p.log.error('Em modo --yes é obrigatório informar --storePassword (ou CAP_APK_STORE_PASSWORD) com mínimo 6 caracteres.');
      p.outro('Init cancelado.');
      process.exitCode = 1;
      return;
    }
    storePassword = await askPassword(
      storeExists ? 'Senha do keystore existente (storePassword):' : 'Senha do keystore (storePassword) — mínimo 6 caracteres:',
      { confirm: !storeExists },
    );
    if (storePassword === null) { p.cancel('Operação cancelada.'); return; }
  }
  if (storePassword.length < 6) {
    p.log.error('storePassword deve ter pelo menos 6 caracteres.');
    p.outro('Init cancelado.');
    process.exitCode = 1;
    return;
  }

  // 4. keyPassword (Enter/vazio reusa storePassword)
  let keyPassword = pick(opts.keyPassword, 'CAP_APK_KEY_PASSWORD');
  if (!keyPassword) {
    if (isYes) keyPassword = storePassword;
    else {
      const v = await p.password({
        message: 'Senha da chave (keyPassword) — Enter para usar a mesma do keystore:',
        validate: (val) => (val && val.length > 0 && val.length < 6 ? 'Senha deve ter pelo menos 6 caracteres' : undefined),
      });
      if (isCancel(v)) { p.cancel('Operação cancelada.'); return; }
      keyPassword = v && v.length > 0 ? v : storePassword;
    }
  }

  // 5. dname e validade (só para keystore novo)
  let dname = pick(opts.dname, 'CAP_APK_DNAME') || DEFAULT_DNAME;
  let validity = String(pick(opts.validity, 'CAP_APK_VALIDITY') || DEFAULT_VALIDITY);
  if (!storeExists && !isYes) {
    const vd = await p.text({
      message: 'DName (Distinguished Name) — Enter para padrão:',
      placeholder: DEFAULT_DNAME,
      initialValue: DEFAULT_DNAME,
    });
    if (isCancel(vd)) { p.cancel('Operação cancelada.'); return; }
    dname = vd.trim() || DEFAULT_DNAME;

    const vv = await p.text({
      message: 'Validade em dias (validity):',
      placeholder: DEFAULT_VALIDITY,
      initialValue: DEFAULT_VALIDITY,
      validate: (val) => (isNaN(parseInt(val, 10)) || parseInt(val, 10) <= 0 ? 'Informe um número positivo' : undefined),
    });
    if (isCancel(vv)) { p.cancel('Operação cancelada.'); return; }
    validity = vv.trim() || DEFAULT_VALIDITY;
  }

  // 6. Cria ou valida o keystore
  const spinner = p.spinner();
  if (storeExists) {
    spinner.start('Validando keystore existente...');
    const chk = keytoolCheck(storeAbs, keyAlias, storePassword);
    if (chk.error && chk.error.code === 'ENOENT') {
      spinner.stop('keytool não encontrado');
      p.log.error('keytool não encontrado. Instale o JDK 17+ e garanta que "keytool" está no PATH.');
      p.outro('Init cancelado.');
      process.exitCode = 1;
      return;
    }
    if (chk.status !== 0) {
      spinner.stop('Keystore inválido para esses dados');
      p.log.error(`Não foi possível abrir ${storeAbs} com o alias "${keyAlias}" e essa senha.`);
      p.outro('Init cancelado.');
      process.exitCode = 1;
      return;
    }
    spinner.stop(`Keystore existente reutilizado ✓ (${storeAbs})`);
  } else {
    fs.mkdirSync(path.dirname(storeAbs), { recursive: true });
    spinner.start('Gerando keystore com keytool...');
    const res = keytoolGenerate(storeAbs, keyAlias, storePassword, keyPassword, dname, validity);
    if (res.error && res.error.code === 'ENOENT') {
      spinner.stop('keytool não encontrado');
      p.log.error('keytool não encontrado. Instale o JDK 17+ e garanta que "keytool" está no PATH.');
      p.outro('Init cancelado.');
      process.exitCode = 1;
      return;
    }
    if (res.status !== 0) {
      spinner.stop('Falha ao gerar keystore');
      p.log.error(`keytool falhou (exit ${res.status}):\n${(res.stdout || '') + (res.stderr || '')}`);
      p.outro('Init cancelado.');
      process.exitCode = 1;
      return;
    }
    spinner.stop(`Keystore criado ✓ (${storeAbs})`);
  }

  // 7. Grava no export_presets.cfg (preset Android)
  const presetsPath = path.join(projectRoot, 'export_presets.cfg');
  const status = updateExportPresets(presetsPath, {
    'keystore/release': storeAbs.replace(/\\/g, '/'),
    'keystore/release_user': keyAlias,
    'keystore/release_password': keyPassword,
  });
  if (status === 'updated') {
    p.log.success('export_presets.cfg atualizado (preset Android: keystore/release, release_user, release_password) ✓');
    p.log.warn('export_presets.cfg agora contém senhas em texto puro. Não o versione sem revisar.');
  } else {
    p.log.warn('Nenhum preset Android em export_presets.cfg (ou o arquivo não existe).');
    p.note(
      `Crie um preset Android no editor (Projeto > Exportar) e preencha:\n` +
      `  Keystore Release: ${storeAbs}\n` +
      `  Usuário: ${keyAlias}\n` +
      `  Senha: (a senha que você informou)`,
      'Configuração manual',
    );
  }

  // 8. .gitignore da raiz do projeto Godot
  try {
    ensureGitignore(projectRoot, ['*.jks', '*.keystore']);
    p.log.success('.gitignore atualizado com *.jks e *.keystore ✓');
  } catch (e) {
    p.log.warn(`Não foi possível atualizar .gitignore: ${e.message}`);
  }

  p.note(
    `Keystore: ${storeAbs}\n` +
    `Alias: ${keyAlias}\n` +
    `Guarde um backup do keystore: sem ele não há atualizações assinadas com a mesma chave.\n` +
    `Exportação headless (nome do preset deve bater com o do export_presets.cfg):\n` +
    `  godot --headless --export-release "Android" build/app-release.apk`,
    'Próximos passos',
  );

  p.outro('CapReleaseAPK init concluído! 🎉');
}
