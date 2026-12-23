// Tema das extensões Eltob. Quem escolhe é a Central (ou o comando `eltob`), que deixa o resultado pronto em
// ~/.config/eltob-theme/tema.json; aqui só se lê. Um tema tem duas partes:
//   desenho  "moldura" ou "atual" (o clássico): uma classe na raiz da tela escolhe as regras do stylesheet.css
//   cores    quando não são as de fábrica, uma folha pronta em folhas/<numero>/cores.css, que vale por cima
// Sem arquivo, ou com ele ilegível, vale a Moldura de fábrica. Trocar não exige sair da sessão.
//
// Cada mexida nas classes da raiz ou nas folhas faz o GNOME refazer o estilo da tela inteira (cerca de 1 s). Por isso
// as extensões não mexem sozinhas: dividem um Coordenador, criado pela primeira que liga e encerrado pela última.
// Arquivo compartilhado: a origem é ~/dev/linux/eltob-ui/ui (copiado por `eltob sincroniza`).
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const PASTA = GLib.build_filenamev([GLib.get_user_config_dir(), 'eltob-theme']);
const ARQUIVO = GLib.build_filenamev([PASTA, 'tema.json']);
const IDS = ['eltob-sidebar', 'nitro', 'eltob-clock', 'claude-usage', 'whatsapp-bridge', 'winv-clipboard', 'link', 'game-launcher'];
const LUGAR = '_eltobTema1';     // muda se a forma do Coordenador mudar

/** Cores do tema em uso (nome → #rrggbb), para o que é desenhado por código. Vazio = as de fábrica. */
export const cores = {};

/** O que o arquivo pede: {de: {id: {nome, cores}}, folha}. */
function le() {
    let d = {};
    try {
        d = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(ARQUIVO)[1])) ?? {};
    } catch { /* sem arquivo ou ilegível: fábrica */ }
    const vale = n => ['moldura', 'atual'].includes(n);
    const limpa = c => Object.fromEntries(Object.entries(c ?? {}).filter(([, v]) => /^#[0-9a-f]{6}$/i.test(v)));
    let folha = null;
    if (/^[\w-]+$/.test(d.folhas ?? '')) {
        const f = GLib.build_filenamev([PASTA, 'folhas', d.folhas, 'cores.css']);
        folha = GLib.file_test(f, GLib.FileTest.EXISTS) ? f : null;
    }
    const de = {};
    for (const id of IDS) {
        const nome = [d.extensoes?.[id], d.geral].find(vale) ?? 'moldura';
        de[id] = {nome, cores: limpa(d.cores_de?.[id] ?? d.cores)};
    }
    return {de, folha};
}

class Coordenador {
    constructor() {
        this._raiz = Main.layoutManager.uiGroup;
        this._clientes = new Set();
        // o que ficou do bloqueio de tela (ver `sai`)
        this._classes = (this._raiz.style_class ?? '').split(/\s+/).filter(c => IDS.some(id => c.endsWith(`-${id}`)) && /^(cores|tema)-/.test(c));
        this._folha = St.ThemeContext.get_for_stage(global.stage).get_theme().get_custom_stylesheets()
            .find(f => f.get_path()?.startsWith(`${PASTA}/folhas/`)) ?? null;
        this._poe(le());
        this._vigia = Gio.File.new_for_path(ARQUIVO).monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
        this._vigiaId = this._vigia.connect('changed', () => {
            // um salvamento gera vários avisos seguidos: lê uma vez só, no fim
            if (this._espera)
                GLib.source_remove(this._espera);
            this._espera = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 80, () => {
                this._espera = 0;
                const novo = le();
                if (JSON.stringify(novo) !== this._chave) {
                    this._poe(novo);
                    [...this._clientes].forEach(c => c._chega());
                }
                return GLib.SOURCE_REMOVE;
            });
        });
    }

    _poe(novo) {
        this._chave = JSON.stringify(novo);
        this.de = novo.de;
        this._trocaClasses(IDS.flatMap(id => [`cores-${id}`, ...novo.de[id].nome === 'atual' ? [] : [`tema-${novo.de[id].nome}-${id}`]]));
        this._trocaFolha(novo.folha);
    }

    // a lista inteira de uma vez: uma mexida, e não uma por classe
    _trocaClasses(novas) {
        const agora = (this._raiz.style_class ?? '').split(/\s+/).filter(Boolean);
        const fica = [...agora.filter(c => !this._classes.includes(c)), ...novas].join(' ');
        this._classes = novas;
        if (fica !== agora.join(' '))
            this._raiz.style_class = fica;
    }

    // monta o conjunto novo de folhas à parte e entrega pronto, como o próprio Shell faz ao trocar de tema
    _trocaFolha(caminho) {
        if ((this._folha?.get_path() ?? null) === caminho)
            return;
        const ctx = St.ThemeContext.get_for_stage(global.stage), velho = ctx.get_theme(), sai = this._folha;
        const novo = new St.Theme({application_stylesheet: velho.application_stylesheet,
            theme_stylesheet: velho.theme_stylesheet, default_stylesheet: velho.default_stylesheet});
        for (const f of velho.get_custom_stylesheets()) {
            if (!sai?.equal(f))
                novo.load_stylesheet(f);
        }
        this._folha = null;
        if (caminho) {
            try {
                const f = Gio.File.new_for_path(caminho);
                novo.load_stylesheet(f);
                this._folha = f;
            } catch (e) {
                console.error(`eltob: a folha de cores não abriu (${e.message}); ficam as de fábrica`);
                Object.values(this.de).forEach(x => (x.cores = {}));
            }
        }
        ctx.set_theme(novo);
    }

    entra(c) {
        this._clientes.add(c);
    }

    /** Devolve true quando saiu a última. */
    sai(c) {
        this._clientes.delete(c);
        if (this._clientes.size)
            return false;
        if (this._espera)
            GLib.source_remove(this._espera);
        this._espera = 0;
        this._vigia.disconnect(this._vigiaId);
        this._vigia.cancel();
        // ao bloquear, o GNOME desliga tudo e religa no desbloqueio: tirar e pôr as marcas refaria a tela duas vezes à toa
        if (Main.sessionMode.currentMode !== 'unlock-dialog') {
            this._trocaClasses([]);
            this._trocaFolha(null);
        }
        return true;
    }
}

export class Tema {
    /** `aoMudar(nome)` é chamado quando desenho ou cores mudam, já com tudo trocado. */
    constructor(id, aoMudar = null) {
        this._id = id;
        this._aoMudar = aoMudar;
        this._geral = Main.layoutManager[LUGAR] ??= new Coordenador();
        this._geral.entra(this);
        this._pega();
    }

    get cores() {
        return cores;
    }

    _pega() {
        const meu = this._geral.de[this._id];
        this.nome = meu.nome;
        this._chave = JSON.stringify(meu);
        for (const k of Object.keys(cores))
            delete cores[k];
        Object.assign(cores, meu.cores);
    }

    _chega() {
        if (JSON.stringify(this._geral.de[this._id]) === this._chave)
            return;
        this._pega();
        try {
            this._aoMudar?.(this.nome);
        } catch (e) {
            logError(e, `eltob: ${this._id} não conseguiu trocar de tema`);
        }
    }

    destroy() {
        if (this._geral?.sai(this))
            delete Main.layoutManager[LUGAR];
        this._geral = null;
    }
}
