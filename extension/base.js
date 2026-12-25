// Peças de base das extensões Eltob: esperas que se limpam sozinhas, programas com limite de tempo e arquivos
// que não corrompem. Só GLib/Gio: serve ao Shell e às janelas de preferências.
// Arquivo compartilhado: a origem é ~/dev/linux/eltob-ui/ui (copiado por `eltob sincroniza`).
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

/** Guarda esperas e o cancelamento de uma extensão. `esvazia()` no destroy() encerra tudo de uma vez. */
export class Cesto {
    constructor() {
        this._ids = new Set();
        this.cancela = new Gio.Cancellable();
    }

    get vazio() {
        return this.cancela.is_cancelled();
    }

    _guarda(cria, fn) {
        if (this.vazio)
            return 0;
        const id = cria(() => {
            this._ids.delete(id);
            fn();
            return GLib.SOURCE_REMOVE;
        });
        this._ids.add(id);
        return id;
    }

    espera(ms, fn) {
        return this._guarda(f => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, f), fn);
    }

    ocioso(fn) {
        return this._guarda(f => GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, f), fn);
    }

    /** Desiste de uma espera. Pode ser chamado com 0 ou com uma que já aconteceu. */
    tira(id) {
        if (this._ids.delete(id))
            GLib.source_remove(id);
    }

    esvazia() {
        this.cancela.cancel();
        for (const id of this._ids)
            GLib.source_remove(id);
        this._ids.clear();
    }
}

/**
 * Roda um programa sem travar o Shell e sempre responde: {ok, codigo, saida, erro, estourou, cancelado}.
 * Passou de `limite` segundos, ou `cancela` foi acionado: o programa é encerrado.
 */
export function roda(argv, {limite = 15, cancela = null} = {}) {
    return new Promise(resolve => {
        const r = {ok: false, codigo: -1, saida: '', erro: '', estourou: false, cancelado: false};
        let proc;
        try {
            // INHERIT_FDS: sem ele o GLib copia o GNOME inteiro (fork) e a tela para uns 11 ms a cada programa; com ele, 0,4 ms
            proc = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE | Gio.SubprocessFlags.INHERIT_FDS);
        } catch (e) {
            resolve({...r, erro: e.message});
            return;
        }
        let relogio = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, limite, () => {
            relogio = 0;
            r.estourou = true;
            proc.force_exit();
            return GLib.SOURCE_REMOVE;
        });
        proc.communicate_utf8_async(null, cancela, (p, res) => {
            if (relogio)
                GLib.source_remove(relogio);
            relogio = 0;
            try {
                const [, saida, erro] = p.communicate_utf8_finish(res);
                Object.assign(r, {saida: saida ?? '', erro: erro ?? '', ok: p.get_successful(),
                    codigo: p.get_if_exited() ? p.get_exit_status() : -1});
            } catch (e) {
                r.cancelado = cancela?.is_cancelled() ?? false;
                r.erro = e.message;
                p.force_exit();
            }
            resolve(r);
        });
    });
}

/** Lê um JSON. Arquivo ilegível não some: é guardado ao lado como `.corrompido` antes de devolver `padrao`. */
export function leJson(caminho, padrao, valida = () => true) {
    let texto;
    try {
        texto = new TextDecoder().decode(GLib.file_get_contents(caminho)[1]);
    } catch {
        return padrao;              // ainda não existe
    }
    try {
        const d = JSON.parse(texto);
        if (valida(d))
            return d;
    } catch { /* cai no resgate */ }
    try {
        const guardado = `${caminho}.corrompido`;
        GLib.file_set_contents(guardado, texto);
        GLib.chmod(guardado, 0o600);
        console.warn(`eltob: ${GLib.path_get_basename(caminho)} estava ilegível; guardei uma cópia em .corrompido`);
    } catch (e) {
        console.error(`eltob: não guardei o arquivo ilegível: ${e.message}`);
    }
    return padrao;
}

/** Grava de uma vez: ou o arquivo novo inteiro, ou o antigo. */
export function gravaJson(caminho, dados) {
    try {
        GLib.mkdir_with_parents(GLib.path_get_dirname(caminho), 0o700);
        Gio.File.new_for_path(caminho).replace_contents(new TextEncoder().encode(JSON.stringify(dados)),
            null, false, Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null);
        return true;
    } catch (e) {
        console.error(`eltob: não gravei ${GLib.path_get_basename(caminho)}: ${e.message}`);
        return false;
    }
}
