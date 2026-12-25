// Claude Usage Indicator — família Indicator (DESIGN.md).
// Anéis que ESVAZIAM (como o OpenBot), cards que acompanham o estado, ritmo, consumo por modelo (gráfico acumulado ou
// lista) e agentes do OpenBot. Tudo que muda a exibição é configurado nas Preferências.
import GObject from 'gi://GObject';
import St from 'gi://St';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';

import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import * as L from './logic.js';
import {Tema} from './tema.js';
import {roda} from './base.js';
import {painel} from './painel.js';

const DATA_DIR = GLib.build_filenamev([GLib.get_user_data_dir(), 'claude-usage']);
const USAGE_FILE = GLib.build_filenamev([DATA_DIR, 'usage.json']);

// ---------------------------------------------------------------------------
// Desenho (Cairo). As cores vêm do tema por propriedades -cu-* (nunca hex no JS).
// ---------------------------------------------------------------------------
function setColor(cr, c, alpha = 1) {
    cr.setSourceRGBA(c.red / 255, c.green / 255, c.blue / 255, (c.alpha / 255) * alpha);
}

/** Anel que esvazia: `frac` (0..1) do círculo colorido a partir do topo, e um traço opcional "onde deveria estar". */
function makeRing(cls) {
    const area = new St.DrawingArea({style_class: `cu-ring ${cls}`, x_expand: true, y_expand: true});
    area.cu = {frac: 0, tick: null, empty: false};
    area.connect('repaint', a => {
        const cr = a.get_context();
        const [w, h] = a.get_surface_size();
        const node = a.get_theme_node();
        // traço do padrão Eltob: 4 px no anel da barra (40), 6 px no do popup (72); nos pequenos, proporcional
        const m = Math.min(w, h);
        const lw = m >= 60 ? 6 : m > 30 ? 4 : Math.max(2, m * 0.13);
        const r = Math.min(w, h) / 2 - lw / 2 - 1;
        const cx = w / 2, cy = h / 2;
        cr.setLineWidth(lw);
        setColor(cr, node.get_color('-cu-track'));
        cr.arc(cx, cy, r, 0, 2 * Math.PI);
        cr.stroke();
        if (!a.cu.empty && a.cu.frac > 0) {
            setColor(cr, node.get_color('-cu-arc'));
            cr.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * Math.min(1, a.cu.frac));
            cr.stroke();
        }
        if (a.cu.tick !== null && w > 40) {
            const ang = -Math.PI / 2 + 2 * Math.PI * a.cu.tick;
            setColor(cr, node.get_color('-cu-tick'));
            cr.setLineWidth(2);
            cr.moveTo(cx + (r - lw / 2 - 1) * Math.cos(ang), cy + (r - lw / 2 - 1) * Math.sin(ang));
            cr.lineTo(cx + (r + lw / 2 + 1) * Math.cos(ang), cy + (r + lw / 2 + 1) * Math.sin(ang));
            cr.stroke();
        }
        cr.$dispose();
    });
    return area;
}

/** Gráfico de linhas do consumo acumulado por modelo + total (tracejado). */
function makeCumChart(slots, kind) {
    const area = new St.DrawingArea({style_class: 'cu-chart', x_expand: true});
    const cum = L.cumulative(slots);
    area.connect('repaint', a => {
        const cr = a.get_context();
        const [w, h] = a.get_surface_size();
        const node = a.get_theme_node();
        // desenho "vidro": sem eixos nem rótulos, área suave sob o total e linhas finas
        const pl = 0, pr = 0, pt = 4, pb = 2, n = slots.length;
        const X = i => pl + (w - pl - pr) * (n > 1 ? i / (n - 1) : 0);
        const mx = cum.max || 1;
        const Y = v => pt + (h - pt - pb) * (1 - v / mx);
        const colors = {S: '-cu-s', H: '-cu-h', O: '-cu-o', T: '-cu-t'};
        const tot = cum.series.T;
        // o resto da janela ainda não aconteceu: trilho fino até o fim e uma marca tracejada em "agora"
        const grid = node.get_color('-cu-grid');
        cr.setSourceRGBA(grid.red / 255, grid.green / 255, grid.blue / 255, 0.5);
        cr.setLineWidth(1);
        cr.moveTo(0, Y(0) - 0.5);
        cr.lineTo(w, Y(0) - 0.5);
        cr.stroke();
        if (tot.length) {
            const nx = Math.round(X(tot[tot.length - 1][0])) + 0.5;
            cr.setDash([3, 3], 0);
            cr.moveTo(nx, pt);
            cr.lineTo(nx, h - pb);
            cr.stroke();
            cr.setDash([], 0);
        }
        if (tot.length > 1) {
            const c = node.get_color(colors.T);
            cr.setSourceRGBA(c.red / 255, c.green / 255, c.blue / 255, 0.12);
            cr.moveTo(X(tot[0][0]), Y(0));
            tot.forEach(([i, v]) => cr.lineTo(X(i), Y(v)));
            cr.lineTo(X(tot[tot.length - 1][0]), Y(0));
            cr.closePath();
            cr.fill();
        }
        for (const k of ['T', 'S', 'H', 'O']) {
            const pts = cum.series[k];
            if (!pts.length)
                continue;
            setColor(cr, node.get_color(colors[k]));
            cr.setLineWidth(1.6);
            pts.forEach(([i, v], j) => (j === 0 ? cr.moveTo(X(i), Y(v)) : cr.lineTo(X(i), Y(v))));
            cr.stroke();
        }
        cr.$dispose();
    });
    return area;
}

/** Barra de duas partes (Claude Code | OpenBot) ou de uma parte (agente). */
function makeBar(parts, max, ob = 0, fixed = false) {
    const area = new St.DrawingArea({style_class: fixed ? 'cu-mbar cu-mbar-fixed' : 'cu-mbar', x_expand: !fixed});
    area.connect('repaint', a => {
        const cr = a.get_context();
        const [w, h] = a.get_surface_size();
        const node = a.get_theme_node();
        const r = h / 2;
        const pill = (x, wd, color) => {
            if (wd <= 0)
                return;
            setColor(cr, color);
            cr.newSubPath();
            cr.arc(x + r, r, r, Math.PI / 2, 3 * Math.PI / 2);
            cr.arc(x + Math.max(wd, 2 * r) - r, r, r, -Math.PI / 2, Math.PI / 2);
            cr.closePath();
            cr.fill();
        };
        pill(0, w, node.get_color('-cu-track'));
        const a1 = max ? (parts / max) * w : 0, a2 = max ? (ob / max) * w : 0;
        pill(0, a1, node.get_color('-cu-cc'));
        if (a2 > 0) {
            cr.save();
            cr.rectangle(a1, 0, a2, h);
            cr.clip();
            pill(a1 - r, a2 + r, node.get_color('-cu-ob'));
            cr.restore();
        }
        cr.$dispose();
    });
    return area;
}

function makeDonut(items) {
    const area = new St.DrawingArea({style_class: 'cu-donut'});
    area.connect('repaint', a => {
        const cr = a.get_context();
        const [w, h] = a.get_surface_size();
        const node = a.get_theme_node();
        const total = items.reduce((s, i) => s + i.tokens, 0) || 1;
        const cx = w / 2, cy = h / 2, R = Math.min(w, h) / 2 - 1;
        let ang = -Math.PI / 2;
        items.forEach((it, i) => {
            const sweep = 2 * Math.PI * it.tokens / total;
            setColor(cr, node.get_color(`-cu-a${Math.min(i, 5)}`));
            cr.moveTo(cx, cy);
            cr.arc(cx, cy, R, ang, ang + sweep);
            cr.closePath();
            cr.fill();
            ang += sweep;
        });
        setColor(cr, node.get_color('-cu-hole'));
        cr.arc(cx, cy, R * 0.66, 0, 2 * Math.PI);
        cr.fill();
        setColor(cr, node.get_color('-cu-label-strong'));
        cr.setFontSize(10);
        const txt = L.fmtTokens(total);
        const ext = cr.textExtents(txt);
        cr.moveTo(cx - ext.width / 2 - ext.xBearing, cy + 3);
        cr.showText(txt);
        cr.$dispose();
    });
    return area;
}

function label(text, cls, props = {}) {
    const l = new St.Label({text, style_class: cls, y_align: Clutter.ActorAlign.CENTER, ...props});
    return l;
}

/** Texto de dica: sempre com quebra de linha (nunca cortado com reticências). */
function hint(text) {
    const l = label(text, 'cu-hint');
    l.clutter_text.set_line_wrap(true);
    return l;
}

function dot(cls) {
    return new St.Widget({style_class: `cu-dot ${cls}`, y_align: Clutter.ActorAlign.CENTER});
}

// St.BoxLayout: `orientation` no GNOME 48+, `vertical` antes disso.
const CONSULTA_S = 60;

function isBoxVertical(box) {
    return box.orientation !== undefined ? box.orientation === Clutter.Orientation.VERTICAL : box.vertical;
}

function setBoxVertical(box, vertical) {
    if (box.orientation !== undefined)
        box.orientation = vertical ? Clutter.Orientation.VERTICAL : Clutter.Orientation.HORIZONTAL;
    else
        box.vertical = vertical;
}

// ---------------------------------------------------------------------------
// Indicador
// ---------------------------------------------------------------------------
const ClaudeIndicator = GObject.registerClass(
class ClaudeIndicator extends PanelMenu.Button {
    _init(ext) {
        super._init(0.5, 'Claude Usage', false);
        this._ext = ext;
        this._settings = ext.getSettings();
        this._data = null;
        this._destroyed = false;
        this._cancel = new Gio.Cancellable();
        this._timer = 0;
        this._cdTimer = 0;

        this._buildPanel();
        this._buildMenu();
        this._watchPanel();

        const keys = ['refresh-interval', 'show-icon', 'label-format', 'value-mode', 'show-reset', 'show-pace',
            'models-visible', 'models-mode', 'models-window', 'agents-visible', 'agents-mode', 'warn-at', 'crit-at'];
        const args = [];
        for (const k of keys) {
            args.push(`changed::${k}`, k === 'refresh-interval' ? () => this._restartTimer() : () => this._render());
        }
        this._settings.connectObject(...args, this);

        this._tick();
        this._restartTimer();
    }

    // ------------------------------------------------------------------ painel
    _buildPanel() {
        const box = new St.BoxLayout({style_class: 'panel-status-menu-box cu-panel'});
        this._panelIcon = new St.Icon({
            gicon: Gio.icon_new_for_string(GLib.build_filenamev([this._ext.path, 'icons', 'claude-symbolic.svg'])),
            style_class: 'system-status-icon',
        });
        box.add_child(this._panelIcon);
        this._panelBox = box;

        // formato novo: anéis + valor + tempo
        this._ringsBox = new St.BoxLayout({style_class: 'cu-bar-rings', y_align: Clutter.ActorAlign.CENTER});
        this._barRings = [];
        this._barGroups = [];
        for (let i = 0; i < 2; i++) {
            if (i === 1) {
                this._barSep = new St.Widget({style_class: 'cu-bar-sep', y_align: Clutter.ActorAlign.CENTER});
                this._ringsBox.add_child(this._barSep);
            }
            const g = new St.BoxLayout({style_class: 'cu-bar-group', y_align: Clutter.ActorAlign.CENTER});
            const ring = makeRing('cu-bar-ring');
            ring.x_expand = false;
            ring.y_expand = false;
            ring.y_align = Clutter.ActorAlign.CENTER;
            const val = label('—', 'cu-bar-val');
            const tri = label('▲', 'cu-bar-tri');
            const time = label('', 'cu-bar-time');
            // na lateral o valor entra no anel (ver _syncOrientation)
            const dial = new St.Widget({layout_manager: new Clutter.BinLayout(), y_align: Clutter.ActorAlign.CENTER});
            dial.add_child(ring);
            g.add_child(dial);
            g.add_child(val);
            g.add_child(tri);
            g.add_child(time);
            this._ringsBox.add_child(g);
            this._barRings.push({ring, dial, val, tri, time});
            this._barGroups.push(g);
        }
        box.add_child(this._ringsBox);

        // formatos antigos (completo, só porcentagem, barras)
        this._panelLabel = label('…', 'cu-panel-label');
        box.add_child(this._panelLabel);
        this.add_child(box);
    }

    // ------------------------------------------------------------------ orientação
    /** Painel na lateral (ex.: Dash to Panel, ligado antes ou depois de nós): empilha o conteúdo da barra. */
    _watchPanel() {
        this._vertical = false;
        this._orientId = 0;
        // o Dash to Panel também mexe nestas caixas; enquanto o painel for vertical, continuam empilhadas
        for (const b of this._barBoxes()) {
            for (const sig of ['notify::orientation', 'notify::vertical']) {
                b.connect(sig, () => {
                    if (this._vertical && !isBoxVertical(b))
                        setBoxVertical(b, true);
                });
            }
        }
        Main.panel.connectObject('notify::allocation', () => this._queueOrientation(), this);
        this._syncOrientation();
    }

    _barBoxes() {
        return [this._panelBox, this._ringsBox, ...this._barGroups];
    }

    // mudar o layout no meio de uma alocação não pode; fica para o próximo ocioso
    _queueOrientation() {
        if (this._orientId)
            return;
        this._orientId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._orientId = 0;
            this._syncOrientation();
            return GLib.SOURCE_REMOVE;
        });
    }

    _syncOrientation() {
        // a alocação, não width/height: com relayout pendente esses devolvem o tamanho preferido (horizontal)
        const alloc = Main.panel.get_allocation_box();
        const v = L.isVerticalPanel(alloc.get_width(), alloc.get_height());
        if (v === this._vertical)
            return;
        this._vertical = v;
        this[v ? 'add_style_class_name' : 'remove_style_class_name']('cu-vertical');
        for (const b of this._barBoxes())
            setBoxVertical(b, v);
        const align = v ? Clutter.ActorAlign.CENTER : Clutter.ActorAlign.FILL;
        const labels = [this._panelLabel, ...this._barRings.flatMap(r => [r.val, r.tri, r.time])];
        for (const a of [this._panelBox, this._panelIcon, this._barSep, ...this._barGroups, ...this._barRings.map(r => r.ring), ...labels])
            a.x_align = align;
        for (const l of labels) {
            l.clutter_text.ellipsize = v ? Pango.EllipsizeMode.NONE : Pango.EllipsizeMode.END;
            l.clutter_text.line_alignment = v ? Pango.Alignment.CENTER : Pango.Alignment.LEFT;
        }
        for (const {dial, val, tri} of this._barRings) {
            dial.x_align = align;
            val.get_parent().remove_child(val);
            if (v)
                dial.add_child(val);
            else
                tri.get_parent().insert_child_below(val, tri);
            val.y_align = Clutter.ActorAlign.CENTER;
        }
        this._render();
    }

    // ------------------------------------------------------------------ popup
    _buildMenu() {
        const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false, style_class: 'cu-item'});
        this._root = new St.BoxLayout({vertical: true, x_expand: true, style_class: 'cu-root'});
        item.add_child(this._root);
        this.menu.addMenuItem(item);

        // cabeçalho
        const head = new St.BoxLayout({style_class: 'cu-head'});
        const av = new St.Bin({style_class: 'cu-avatar', y_align: Clutter.ActorAlign.CENTER, child: new St.Icon({
            gicon: Gio.icon_new_for_string(GLib.build_filenamev([this._ext.path, 'icons', 'claude-symbolic.svg'])),
            style_class: 'cu-avatar-icon',
        })});
        const titles = new St.BoxLayout({vertical: true, x_expand: true, style_class: 'cu-titles'});
        titles.add_child(label('Claude', 'cu-title'));
        this._ago = label('', 'cu-sub');
        titles.add_child(this._ago);
        this._plan = label('', 'cu-pill');
        head.add_child(av);
        head.add_child(titles);
        head.add_child(this._plan);
        this._root.add_child(head);

        // estado (login/expirado/indisponível)
        this._status = label('', 'cu-status');
        this._status.clutter_text.set_line_wrap(true);
        this._status.visible = false;
        this._root.add_child(this._status);

        // anéis
        const rings = new St.BoxLayout({style_class: 'cu-rings', x_expand: true});
        this._cards = [this._makeCard(_('Sessão · 5 h')), this._makeCard(_('Semana'))];
        for (const c of this._cards)
            rings.add_child(c.box);
        this._root.add_child(rings);
        // cada cartão diz só quando a cota acaba no ritmo atual (some quando não há alerta)
        for (const c of this._cards) {
            c.hint = label('', 'cu-hint cu-card-hint', {x_align: Clutter.ActorAlign.CENTER});
            c.hint.visible = false;
            c.box.add_child(c.hint);
        }

        // blocos dinâmicos
        this._modelsBlock = this._makeSection(_('Consumo por modelo'));
        this._agentsBlock = this._makeSection(_('Agentes do OpenBot'));
        this._root.add_child(this._modelsBlock.box);
        this._root.add_child(this._agentsBlock.box);

        // rodapé
        const foot = new St.BoxLayout({style_class: 'cu-foot'});
        for (const [text, icon, fn] of [[_('Atualizar agora'), 'view-refresh-symbolic', () => this._tick(true)],
            [_('Preferências'), 'preferences-system-symbolic', () => { this.menu.close(); this._ext.openPreferences(); }]]) {
            const inner = new St.BoxLayout({style_class: 'cu-btn-in', x_align: Clutter.ActorAlign.CENTER});
            inner.add_child(new St.Icon({icon_name: icon, icon_size: 16, y_align: Clutter.ActorAlign.CENTER}));
            inner.add_child(new St.Label({text, y_align: Clutter.ActorAlign.CENTER}));
            const b = new St.Button({child: inner, can_focus: true, x_expand: true, style_class: 'cu-btn', accessible_name: text});
            b.connect('clicked', fn);
            foot.add_child(b);
        }
        this._root.add_child(foot);
    }

    _makeCard(title) {
        const box = new St.BoxLayout({vertical: true, x_expand: true, style_class: 'cu-card cu-off'});
        const t = label(title.toLocaleUpperCase(), 'cu-card-title', {x_align: Clutter.ActorAlign.CENTER});
        const wrap = new St.Widget({style_class: 'cu-gauge', layout_manager: new Clutter.BinLayout(), x_align: Clutter.ActorAlign.CENTER});
        const ring = makeRing('cu-gauge-ring');
        const center = new St.BoxLayout({vertical: true, x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER});
        const val = label('—', 'cu-gauge-val', {x_align: Clutter.ActorAlign.CENTER});
        const cap = label('', 'cu-gauge-cap', {x_align: Clutter.ActorAlign.CENTER});
        center.add_child(val);
        center.add_child(cap);
        wrap.add_child(ring);
        wrap.add_child(center);
        const reset = label('', 'cu-card-reset', {x_align: Clutter.ActorAlign.CENTER});
        const chip = label('', 'cu-chip', {x_align: Clutter.ActorAlign.CENTER});
        box.add_child(t);
        box.add_child(wrap);
        box.add_child(reset);
        box.add_child(chip);
        return {box, ring, val, cap, reset, chip};
    }

    _makeSection(title) {
        const box = new St.BoxLayout({vertical: true, style_class: 'cu-section'});
        const head = new St.BoxLayout({style_class: 'cu-section-head'});
        head.add_child(label(title.toLocaleUpperCase(), 'cu-section-title', {x_expand: true}));
        const note = label('', 'cu-section-note');
        head.add_child(note);
        const body = new St.BoxLayout({vertical: true, style_class: 'cu-section-body'});
        box.add_child(head);
        box.add_child(body);
        return {box, note, body};
    }

    // ------------------------------------------------------------------ dados
    _restartTimer() {
        if (this._timer) {
            GLib.source_remove(this._timer);
            this._timer = 0;
        }
        const iv = Math.max(15, this._settings.get_int('refresh-interval'));
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, iv, () => {
            this._tick();
            return GLib.SOURCE_CONTINUE;
        });
        if (!this._cdTimer) {
            // só reescreve os textos de contagem (sem I/O)
            this._cdTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 30, () => {
                if (this._data)
                    this._render();
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    _tick(force = false) {
        const script = GLib.build_filenamev([this._ext.path, 'claude-usage-tracker.py']);
        const argv = ['python3', script];
        if (force)
            argv.push('--force');
        // uma consulta por vez; o pedido feito na mão no meio de outra roda logo depois dela
        if (this._consultando) {
            this._depois ||= force;
            return;
        }
        this._consultando = true;
        roda(argv, {limite: CONSULTA_S, cancela: this._cancel}).then(() => {
            this._consultando = false;
            if (this._destroyed)
                return;
            this._loadData();
            if (this._depois) {
                this._depois = false;
                this._tick(true);
            }
        }).catch(logError);
    }

    _loadData() {
        if (this._destroyed)
            return;
        Gio.File.new_for_path(USAGE_FILE).load_contents_async(this._cancel, (f, res) => {
            if (this._destroyed)
                return;
            try {
                const [ok, raw] = f.load_contents_finish(res);
                if (ok) {
                    this._data = JSON.parse(new TextDecoder().decode(raw));
                    this._render();
                    this._tickerCheck();
                }
            } catch (_e) {
                if (!this._destroyed)
                    this._panelLabel.text = '—';
            }
        });
    }

    // ------------------------------------------------------------------ ticker
    /** Acha o executável do Claude Code (o PATH do GNOME Shell costuma não ter ~/.local/bin). */
    _findClaude() {
        const home = GLib.get_home_dir();
        const cands = [GLib.build_filenamev([home, '.local', 'bin', 'claude']),
            GLib.build_filenamev([home, '.claude', 'local', 'claude']), '/usr/local/bin/claude', '/usr/bin/claude'];
        return cands.find(c => GLib.file_test(c, GLib.FileTest.IS_EXECUTABLE)) ?? GLib.find_program_in_path('claude');
    }

    /** Se for a hora e não houver sessão ativa, manda uma mensagem mínima (Haiku, ~600 tokens) para iniciá-la. */
    _tickerCheck() {
        if (this._destroyed || this._tickerBusy)
            return;
        const s = this._settings;
        const nowMs = Date.now();
        const dec = L.tickerDecision({
            nowMs,
            cfg: {enabled: s.get_boolean('ticker-enabled'), time: s.get_string('ticker-time'), continuous: s.get_boolean('ticker-continuous'),
                until: s.get_string('ticker-until'), days: Array.from(s.get_value('ticker-days').deepUnpack())},
            data: this._data,
            lastFiredMs: Number(s.get_int64('ticker-last-fired')),
            lastAttemptMs: this._tickerAttempt ?? 0,
            strikes: this._tickerStrikes ?? 0,
        });
        if (dec.reason === 'active') {
            this._tickerStrikes = 0;
            this._tickerWarned = false;
        }
        if (dec.reason === 'broken' && !this._tickerWarned) {
            this._tickerWarned = true;
            Main.notify(_('Claude Usage'), _('O ticker mandou a mensagem, mas a sessão de 5 h não abriu. Parei de insistir.'));
        }
        if (!dec.fire)
            return;
        const lastFired = Number(s.get_int64('ticker-last-fired'));
        if (lastFired && nowMs - lastFired < 2 * 3600 * 1000)   // disparou há pouco e continua sem sessão
            this._tickerStrikes = (this._tickerStrikes ?? 0) + 1;
        const claude = this._findClaude();
        if (!claude)
            return;
        this._tickerBusy = true;
        this._tickerAttempt = nowMs;
        const cwd = GLib.build_filenamev([GLib.get_user_cache_dir(), 'claude-usage', 'ticker']);
        GLib.mkdir_with_parents(cwd, 0o700);
        const done = ok => {
            this._tickerBusy = false;
            if (this._destroyed)
                return;
            if (ok) {
                s.set_int64('ticker-last-fired', Date.now());
                Main.notify(_('Claude Usage'), _('Sessão de 5 h iniciada pelo ticker.'));
                this._tick(true);
            }
        };
        try {
            const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE | Gio.SubprocessFlags.INHERIT_FDS});
            launcher.set_cwd(cwd);
            // sem ferramentas, sem plugins/hooks/MCP e sem gravar a conversa: só uma mensagem curta
            const proc = launcher.spawnv([claude, '-p', 'ok', '--model', 'haiku', '--tools', '', '--no-session-persistence',
                '--disable-slash-commands', '--setting-sources', '', '--strict-mcp-config', '--system-prompt', 'Responda apenas: ok']);
            let kill = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 90, () => {
                kill = 0;
                proc.force_exit();
                return GLib.SOURCE_REMOVE;
            });
            proc.wait_check_async(null, (p, res) => {
                if (kill)
                    GLib.source_remove(kill);
                let ok = false;
                try {
                    ok = p.wait_check_finish(res);
                } catch (_e) { /* falhou: tenta de novo depois do intervalo */ }
                done(ok);
            });
        } catch (_e) {
            this._tickerBusy = false;
        }
    }

    _cfg() {
        const s = this._settings;
        const fmt = s.get_string('label-format');
        return {
            valueMode: s.get_string('value-mode'),
            format: fmt === 'pct-only' ? 'compact' : fmt,
            showReset: s.get_boolean('show-reset'),
            showPace: s.get_boolean('show-pace'),
            warnAt: s.get_int('warn-at'),
            critAt: s.get_int('crit-at'),
            modelsVisible: s.get_boolean('models-visible'),
            modelsMode: s.get_string('models-mode'),
            modelsWindow: s.get_string('models-window'),
            agentsVisible: s.get_boolean('agents-visible'),
            agentsMode: s.get_string('agents-mode'),
        };
    }

    // ------------------------------------------------------------------ desenho
    _render() {
        const d = this._data;
        if (!d || this._destroyed)
            return;
        const cfg = this._cfg();
        const nowMs = Date.now();
        const session = d.session ?? {}, week = d.week ?? {};

        this._panelIcon.visible = this._settings.get_boolean('show-icon');
        this._plan.text = L.planLabel(d.plan).toUpperCase();
        const gen = d.generated_at ? new Date(d.generated_at).getTime() : 0;
        this._ago.text = (d.stale ? '⏳ ' : '') + L.agoLabel(gen, nowMs);

        let status = '';
        if (!d.has_credentials)
            status = _('Faça login no Claude Code para ver o uso.');
        else if (d.token_expired)
            status = _('Sessão expirada — reabra o Claude Code.');
        else if (!d.api_source)
            status = _('Uso indisponível no momento.');
        this._status.visible = status !== '';
        this._status.text = status;

        const levels = [L.level(session.pct, cfg.warnAt, cfg.critAt, session.severity),
            L.level(week.pct, cfg.warnAt, cfg.critAt, week.severity)];

        this._renderBar(cfg, session, week, nowMs, levels);
        this._renderCards(cfg, [session, week], [L.SESSION_SEC, L.WEEK_SEC], nowMs, levels);
        this._renderModels(cfg, d.consumption);
        this._renderAgents(cfg, d.consumption);
    }

    _renderBar(cfg, session, week, nowMs, levels) {
        const rings = cfg.format === 'rings';
        this._ringsBox.visible = rings;
        this._panelLabel.visible = !rings;
        if (rings) {
            const info = L.barRings({session, week, cfg, nowMs});
            info.forEach((r, i) => {
                const w = this._barRings[i];
                if (r.empty) {
                    w.val.text = '—';
                    w.tri.visible = false;
                    w.time.text = '';
                    w.ring.cu.empty = true;
                    w.ring.style_class = 'cu-ring cu-bar-ring cu-off';
                } else {
                    w.val.text = `${r.value}%`;
                    w.val.style_class = `cu-bar-val cu-${r.level}`;
                    w.tri.visible = false;   // no padrão, o ritmo alto pinta a legenda de amarelo (sem o triângulo)
                    w.time.style_class = r.alert ? 'cu-bar-time cu-warn' : 'cu-bar-time';
                    w.time.text = r.reset;
                    w.time.visible = r.reset !== '';
                    w.ring.cu.empty = false;
                    w.ring.cu.frac = r.ringFrac;
                    w.ring.style_class = `cu-ring cu-bar-ring cu-${r.level}`;
                }
                w.ring.queue_repaint();
            });
        } else {
            const text = L.legacyBar({session, week, cfg, nowMs});
            this._panelLabel.text = this._vertical ? L.stackText(text) : text;
            this._panelLabel.style_class = `cu-panel-label cu-${L.worstLevel(levels)}`;
        }
    }

    _renderCards(cfg, wins, windowSecs, nowMs, levels) {
        wins.forEach((w, i) => {
            const c = this._cards[i];
            if (w.pct === null || w.pct === undefined) {
                c.box.style_class = 'cu-card cu-off';
                c.val.text = '—';
                c.cap.text = '';
                c.reset.text = '';
                c.chip.text = '';
                c.ring.cu.empty = true;
                c.ring.cu.tick = null;
                c.ring.queue_repaint();
                return;
            }
            const used = cfg.valueMode === 'used';
            const resetMs = w.reset_at ? new Date(w.reset_at).getTime() : 0;
            const p = L.pace({usedPct: w.pct, resetAtMs: resetMs, windowSec: windowSecs[i], nowMs});
            c.box.style_class = `cu-card cu-${levels[i]}`;
            c.val.text = `${L.shown(w.pct, cfg.valueMode)}%`;
            c.cap.text = used ? _('USADO') : _('RESTAM');
            c.reset.text = resetMs ? _('reinicia em %s').format(L.countdown((resetMs - nowMs) / 1000)) : '';
            c.chip.text = cfg.showPace && L.paceAlert(p) ? L.paceText(p).toLocaleUpperCase() : '';
            c.chip.visible = c.chip.text !== '';
            c.ring.cu.empty = false;
            c.ring.cu.frac = used ? w.pct / 100 : (100 - w.pct) / 100;
            c.ring.cu.tick = p ? (used ? p.expectedUsed : 100 - p.expectedUsed) / 100 : null;
            c.ring.queue_repaint();
        });
        wins.forEach((w, i) => {
            const p = w.pct == null ? null : L.pace({usedPct: w.pct, resetAtMs: w.reset_at ? new Date(w.reset_at).getTime() : 0,
                windowSec: windowSecs[i], nowMs});
            const hint = this._cards[i].hint;
            hint.text = cfg.showPace && L.paceAlert(p) && p.emptyInSec ? _('acaba em ≈ %s').format(L.countdown(p.emptyInSec)) : '';
            hint.visible = hint.text !== '';
        });
    }

    _renderModels(cfg, cons) {
        const sec = this._modelsBlock;
        sec.box.visible = cfg.modelsVisible;
        if (!cfg.modelsVisible)
            return;
        sec.body.destroy_all_children();
        const win = cfg.modelsWindow === 'session' ? 'session' : 'week';
        sec.note.text = win === 'week' ? _('semana') : _('sessão');
        if (!cons?.[win]) {
            sec.body.add_child(hint(_('Sem dados de consumo ainda.')));
            return;
        }
        if (cfg.modelsMode === 'list') {
            const mr = L.modelRows(cons.models?.[win]);
            for (const r of mr.rows) {
                const row = new St.BoxLayout({style_class: 'cu-row'});
                row.add_child(label(r.name, 'cu-row-name'));
                const bar = makeBar(r.cc, mr.max, r.ob);
                row.add_child(bar);
                row.add_child(label(L.fmtTokens(r.total), 'cu-row-val'));
                sec.body.add_child(row);
            }
            const legend = new St.BoxLayout({style_class: 'cu-legend'});
            for (const [cls, text] of [['cu-dot-cc', 'Claude Code'], ['cu-dot-ob', 'OpenBot']]) {
                legend.add_child(dot(cls));
                legend.add_child(label(text, 'cu-legend-text'));
            }
            sec.body.add_child(legend);
            sec.body.add_child(hint(`Claude Code ${Math.round(mr.ccShare * 100)}% · OpenBot ${Math.round(mr.obShare * 100)}%`));
        } else {
            sec.body.add_child(makeCumChart(cons[win].slots, win));
            const legend = new St.BoxLayout({style_class: 'cu-legend'});
            for (const [cls, text] of [['cu-dot-s', 'Sonnet'], ['cu-dot-h', 'Haiku'], ['cu-dot-o', 'Opus'], ['cu-dot-t', _('total')]]) {
                legend.add_child(dot(cls));
                legend.add_child(label(text, 'cu-legend-text'));
            }
            sec.body.add_child(legend);
            sec.body.add_child(hint(_('Soma acumulada desde o início da janela, até agora.')));
        }
        const ex = Object.entries(cons.excluded ?? {});
        if (ex.length)
            sec.body.add_child(hint(_('%s fica fora da cota do Claude (não entra no gráfico).').format(ex.map(([m]) => m).join(', '))));
        sec.body.add_child(hint(_('Tokens novos (sem leitura de cache). Mostra onde foi o uso, não a % exata da cota.')));
    }

    _renderAgents(cfg, cons) {
        const sec = this._agentsBlock;
        const agents = cons?.agents ?? [];
        sec.box.visible = cfg.agentsVisible && agents.length > 0;
        if (!sec.box.visible)
            return;
        sec.body.destroy_all_children();
        sec.note.text = _('tokens novos');
        const v = L.agentsView(agents, 4);
        if (cfg.agentsMode === 'donut') {
            const row = new St.BoxLayout({style_class: 'cu-donut-row'});
            row.add_child(makeDonut(v.donut));
            const legend = new St.BoxLayout({vertical: true, x_expand: true, style_class: 'cu-donut-legend'});
            v.donut.forEach((a, i) => {
                const li = new St.BoxLayout({style_class: 'cu-row'});
                li.add_child(dot(`cu-dot-a${Math.min(i, 5)}`));
                li.add_child(label(a.name, 'cu-row-name cu-ellipsis', {x_expand: true}));
                li.add_child(label(`${Math.round(a.tokens / (v.total || 1) * 100)}%`, 'cu-row-val'));
                legend.add_child(li);
            });
            row.add_child(legend);
            sec.body.add_child(row);
        } else {
            for (const a of v.top) {
                const row = new St.BoxLayout({style_class: 'cu-row'});
                row.add_child(label(a.name, 'cu-row-name cu-ellipsis', {x_expand: true}));
                row.add_child(makeBar(a.tokens, v.max, 0, true));
                row.add_child(label(`${L.fmtTokens(a.tokens)} · ${a.turns} t`, 'cu-row-val cu-row-val-wide'));
                sec.body.add_child(row);
            }
        }
        sec.body.add_child(hint(_('Desde o início da semana. O Claude Code está no bloco por modelo.')));
    }

    destroy() {
        this._destroyed = true;
        this._cancel.cancel();
        if (this._timer) {
            GLib.source_remove(this._timer);
            this._timer = 0;
        }
        if (this._cdTimer) {
            GLib.source_remove(this._cdTimer);
            this._cdTimer = 0;
        }
        this._settings.disconnectObject(this);
        Main.panel.disconnectObject(this);
        if (this._orientId) {
            GLib.source_remove(this._orientId);
            this._orientId = 0;
        }
        super.destroy();
    }
});

export default class ClaudeUsageExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._posHandler = this._settings.connect('changed::panel-position', () => this._reposition());
        this._tema = new Tema('claude-usage');
        this._create();
    }

    _create() {
        const ind = this._indicator = new ClaudeIndicator(this);
        ind.eltobPainel = p => painel(ind, p, () => this._tema?.nome !== 'atual');
        switch (this._settings.get_string('panel-position')) {
        case 'left':
            Main.panel.addToStatusArea(this.uuid, this._indicator, -1, 'left');
            break;
        case 'left-edge':
            Main.panel.addToStatusArea(this.uuid, this._indicator, 0, 'left');
            break;
        default:
            Main.panel.addToStatusArea(this.uuid, this._indicator);
        }
    }

    _reposition() {
        delete Main.panel.statusArea[this.uuid];
        this._indicator?.destroy();
        this._indicator = null;
        this._create();
    }

    disable() {
        if (this._posHandler) {
            this._settings.disconnect(this._posHandler);
            this._posHandler = null;
        }
        this._indicator?.destroy();
        this._indicator = null;
        this._tema?.destroy();
        this._tema = null;
        this._settings = null;
    }
}
