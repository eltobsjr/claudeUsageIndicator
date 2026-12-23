// Tema das extensões Eltob: "atual" ou outro nome (ex.: "moldura"). A escolha geral e a de cada extensão ficam
// em ~/.config/eltob-theme/tema.json: {"geral": "moldura", "extensoes": {"nitro": "atual"}}.
// O tema é uma classe na raiz da tela: o CSS de cada extensão traz as regras de todos os temas
// (geradas pelo eltob-setup.py) e só as da classe presente valem. Trocar não recarrega folha nenhuma.
// Arquivo compartilhado: a origem é ~/dev/linux/eltob-ui/ui (copiado por sync.sh).
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const ARQUIVO = GLib.build_filenamev([GLib.get_user_config_dir(), 'eltob-theme', 'tema.json']);

function le(id) {
    try {
        const d = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(ARQUIVO)[1]));
        const nome = d.extensoes?.[id] ?? d.geral;
        return typeof nome === 'string' && /^[a-z]+$/.test(nome) ? nome : 'atual';
    } catch {
        return 'atual';      // sem arquivo, ou ilegível: o visual de sempre
    }
}

export class Tema {
    /** `aoMudar(nome)` é chamado quando a escolha muda, já com a classe trocada. */
    constructor(id, aoMudar = null) {
        this._id = id;
        this._aoMudar = aoMudar;
        this._raiz = Main.layoutManager.uiGroup;
        this._poe(le(id));
        this._vigia = Gio.File.new_for_path(ARQUIVO).monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
        this._vigiaId = this._vigia.connect('changed', () => {
            // um salvamento gera vários avisos seguidos: lê uma vez só, no fim
            if (this._espera)
                GLib.source_remove(this._espera);
            this._espera = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 80, () => {
                this._espera = 0;
                const novo = le(this._id);
                if (novo !== this.nome) {
                    this._poe(novo);
                    this._aoMudar?.(novo);
                }
                return GLib.SOURCE_REMOVE;
            });
        });
    }

    _poe(nome) {
        if (this._classe)
            this._raiz.remove_style_class_name(this._classe);
        this.nome = nome;
        this._classe = nome === 'atual' ? null : `tema-${nome}-${this._id}`;
        if (this._classe)
            this._raiz.add_style_class_name(this._classe);
    }

    destroy() {
        if (this._espera)
            GLib.source_remove(this._espera);
        this._espera = 0;
        this._vigia.disconnect(this._vigiaId);
        this._vigia.cancel();
        if (this._classe)
            this._raiz.remove_style_class_name(this._classe);
        this._classe = null;
    }
}
