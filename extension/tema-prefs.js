// Grupo "Tema" das preferências, igual em todas as extensões Eltob.
// Arquivo compartilhado: a origem é ~/dev/linux/eltob-ui/ui (copiado por sync.sh).
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

const ARQUIVO = GLib.build_filenamev([GLib.get_user_config_dir(), 'eltob-theme', 'tema.json']);
export const TEMAS = [['atual', 'Atual'], ['moldura', 'Moldura']];

function le() {
    try {
        return JSON.parse(new TextDecoder().decode(GLib.file_get_contents(ARQUIVO)[1])) ?? {};
    } catch {
        return {};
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
function linhaTema(id, titulo, sub) {
    return escolha(titulo, sub, [['', 'Seguir o geral'], ...TEMAS], le().extensoes?.[id] ?? '', nome => {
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
    g.add(linhaTema(id, 'Tema desta extensão', 'Pode seguir o tema geral ou ter o seu'));
    for (const [outra, nome] of outras)
        g.add(linhaTema(outra, nome, 'Não tem janela de preferências própria'));
    g.add(escolha('Tema geral', 'Vale para a barra e para todas as extensões que seguem o geral', TEMAS,
        d.geral ?? 'atual', nome => grava({...le(), geral: nome})));
    return g;
}
