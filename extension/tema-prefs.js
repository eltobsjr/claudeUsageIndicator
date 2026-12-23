// Grupo "Tema" das preferências, igual em todas as extensões Eltob, e as cores do tema para o que elas desenham.
// Com a Central instalada (comando `eltob`), oferece todos os temas; sem ela, só os dois desenhos de fábrica.
// Arquivo compartilhado: a origem é ~/dev/linux/eltob-ui/ui (copiado por `eltob sincroniza`).
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

const ARQUIVO = GLib.build_filenamev([GLib.get_user_config_dir(), 'eltob-theme', 'tema.json']);
const DESENHOS = [['moldura', 'Moldura'], ['atual', 'Clássico']];
// as cores que os desenhos das preferências trazem escritas → nome no tema
const FABRICA = {'#363a4f': 'surface0', '#cad3f5': 'text', '#24273a': 'base', '#f5a97f': 'peach', '#8087a2': 'overlay1',
    '#b7bdf8': 'lavender', '#a5adcb': 'subtext0', '#c6a0f6': 'mauve', '#a6da95': 'green', '#eed49f': 'yellow', '#8aadf4': 'blue',
    '#5b6078': 'surface2', '#494d64': 'surface1', '#181926': 'crust', '#1e2030': 'mantle', '#ed8796': 'red'};

function le() {
    try {
        return JSON.parse(new TextDecoder().decode(GLib.file_get_contents(ARQUIVO)[1])) ?? {};
    } catch {
        return {};
    }
}

/** Troca as cores escritas em um CSS de preferências pelas do tema em uso. */
export function tinge(css) {
    const c = le().cores ?? {};
    return css.replace(/#[0-9a-f]{6}\b/gi, h => c[FABRICA[h.toLowerCase()]] ?? h);
}

const central = () => {
    const f = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'eltob']);
    return GLib.file_test(f, GLib.FileTest.IS_EXECUTABLE) ? f : null;
};

function chama(...args) {
    try {
        Gio.Subprocess.new([central(), ...args], Gio.SubprocessFlags.STDOUT_SILENCE);
    } catch (e) {
        console.error(`eltob: ${e.message}`);
    }
}

function grava(d) {
    GLib.mkdir_with_parents(GLib.path_get_dirname(ARQUIVO), 0o755);
    Gio.File.new_for_path(ARQUIVO).replace_contents(new TextEncoder().encode(`${JSON.stringify(d, null, 1)}\n`),
        null, false, Gio.FileCreateFlags.NONE, null);
}

function escolha(titulo, sub, opcoes, atual, aoMudar) {
    const linha = new Adw.ComboRow({title: titulo, subtitle: sub, model: Gtk.StringList.new(opcoes.map(o => o[1]))});
    linha.selected = Math.max(0, opcoes.findIndex(o => o[0] === atual));
    linha.connect('notify::selected', () => aoMudar(opcoes[linha.selected][0]));
    return linha;
}

/** Linha com o tema de uma extensão (`id`, o mesmo do Tema). */
function linhaTema(id, titulo, sub, d) {
    if (central())
        return escolha(titulo, sub, [['', 'Seguir o sistema'], ...d.temas ?? []], d.escolhas?.[id] ?? '',
            t => chama('tema', t || 'seguir', '--extensao', id));
    return escolha(titulo, sub, [['', 'Seguir o geral'], ...DESENHOS], d.extensoes?.[id] ?? '', nome => {
        const n = le();
        n.extensoes ??= {};
        if (nome)
            n.extensoes[id] = nome;
        else
            delete n.extensoes[id];
        grava(n);
    });
}

/** `id` da extensão dona da janela; `outras`: [[id, nome], …] de extensões que não têm janela própria. */
export function grupoTema(id, outras = []) {
    const g = new Adw.PreferencesGroup({title: 'Tema', description: 'Vale na hora, sem sair da sessão.'});
    const d = le();
    g.add(linhaTema(id, 'Tema desta extensão', 'Pode seguir o tema do sistema ou ter o seu', d));
    for (const [outra, nome] of outras)
        g.add(linhaTema(outra, nome, 'Não tem janela de preferências própria', d));
    if (central()) {
        const linha = new Adw.ActionRow({title: 'Tema do sistema', subtitle: 'Cores, desenho, aplicativos e terminal', activatable: true});
        linha.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic'}));
        linha.connect('activated', () => chama('central'));
        g.add(linha);
    } else {
        g.add(escolha('Tema geral', 'Vale para a barra e para todas as extensões que seguem o geral', DESENHOS,
            d.geral ?? 'moldura', nome => grava({...le(), geral: nome})));
    }
    return g;
}
