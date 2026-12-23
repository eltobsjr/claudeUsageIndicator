// Painel do Claude na Moldura (contrato `eltobPainel`, da barra Eltob). As contas vêm do logic.js, as mesmas do menu.
import * as L from './logic.js';

const COR = {ok: 'folha', warn: 'ocre', crit: 'brasa'};
const BARRA = {ok: '', warn: 'ocre', crit: 'brasa'};

export function painel(ind, p, ativo) {
    const janelas = () => {
        const d = ind._data, cfg = ind._cfg(), agora = Date.now();
        return [[d?.session, 'A sessão'], [d?.week, 'a semana']].map(([w, nome]) => {
            if (w?.pct === null || w?.pct === undefined)
                return null;
            const fim = w.reset_at ? new Date(w.reset_at).getTime() : 0;
            return {nome, v: L.shown(w.pct, cfg.valueMode), nivel: L.level(w.pct, cfg.warnAt, cfg.critAt, w.severity),
                falta: fim ? L.countdown((fim - agora) / 1000).replace(/^(\d+)m$/, '$1 min') : ''};
        });
    };
    const verbo = () => (ind._cfg().valueMode === 'used' ? 'usado' : 'restam');
    const medidas = () => {
        const m = [p.medida(`Sessão, ${verbo()}`, '—', 0), p.medida(`Semana, ${verbo()}`, '—', 0)];
        return [p.grade(2, m, 16, 24), () => janelas().forEach((j, i) => m[i].poe(j ? `${j.v}%` : '—', (j?.v ?? 0) / 100, BARRA[j?.nivel] ?? ''))];
    };
    const frase = () => {
        const l = p.paragrafo('');
        return [l, () => {
            const d = ind._data, [s, w] = janelas();
            if (d && !d.has_credentials)
                l.text = 'Faça login no Claude Code para ver o uso.';
            else if (d?.token_expired)
                l.text = 'A sessão expirou. Abra o Claude Code de novo.';
            else if (s?.falta && w?.falta)
                l.text = `A sessão reinicia em ${s.falta}, e a semana, em ${w.falta}.`;
            else
                l.text = d ? '' : 'Buscando o uso…';
            l.visible = l.text !== '';
        }];
    };
    const janela = () => (ind._cfg().modelsWindow === 'session' ? 'session' : 'week');
    const modelos = () => {
        const mr = L.modelRows(ind._data?.consumption?.models?.[janela()]);
        if (!mr.rows.length)
            return [p.paragrafo('Sem consumo registrado ainda.')];
        const m = L.MODEL_KEYS.map(k => {
            const r = mr.rows.find(x => x.key === k), f = (r?.total ?? 0) / (mr.total || 1);
            return p.medida(L.MODEL_NAME[k], `${Math.round(f * 100)}%`, f);
        });
        return [p.grade(3, m, 16)];
    };
    const botoes = painelBarra => p.seletor(['Atualizar', 'Preferências'], null, id => {
        if (id === 'Atualizar') {
            ind._tick(true);
            return;
        }
        painelBarra.fecha(true);
        ind._ext.openPreferences();
    });
    const junta = (caixa, partes) => {
        const v = partes.filter(Boolean).map(x => (Array.isArray(x) ? x : [x]));
        v.forEach(([a]) => caixa.add_child(a));
        return () => v.forEach(([, f]) => f?.());
    };
    // consumo novo chega por arquivo: remonta os modelos só quando ele muda
    const vigia = (painelBarra, f) => {
        const antes = ind._data?.generated_at;
        return () => {
            if (ind._data?.generated_at !== antes)
                painelBarra.refaz();
            else
                f();
        };
    };
    const grafico = () => {
        const slots = ind._data?.consumption?.[janela()]?.slots;
        if (!slots?.length)
            return null;
        const c = L.cumulative(slots), topo = c.max || 1;
        const linha = k => {
            const out = Array(slots.length).fill(null);
            c.series[k].forEach(([i, v]) => (out[i] = v / topo));
            return out;
        };
        return p.grafico(() => [{cor: 'ceu', pontos: linha('S')}, {cor: 'ocre', pontos: linha('H')}, {cor: 'folha', pontos: linha('O')}]);
    };

    return {
        larguras: [380, 400, 420],
        altura: 177,
        ativo,
        original: () => ind.menu,
        ilha(caixa) {
            const as = [p.anel(), p.anel()], ts = [0, 1].map(() => p.texto('', 'em-rotulo', {x_align: 2}));
            as.forEach((a, i) => {
                caixa.add_child(a);
                caixa.add_child(ts[i]);
            });
            return () => janelas().forEach((j, i) => {
                as[i].poe(j ? j.v : null, COR[j?.nivel] ?? 'folha');
                ts[i].text = j?.falta ?? '';
            });
        },
        resumo: caixa => junta(caixa, [medidas(), frase()]),
        menu: (caixa, b) => vigia(b, junta(caixa, [medidas(), frase(),
            p.subtitulo(janela() === 'week' ? 'Consumo por modelo na semana' : 'Consumo por modelo na sessão'), modelos(), botoes(b)])),
        tudo: (caixa, b) => {
            const ag = L.agentsView(ind._data?.consumption?.agents, 4), g = grafico();
            if (g)
                g.style = 'margin-bottom: 14px;';
            return vigia(b, junta(caixa, [medidas(), frase(),
                p.subtitulo(janela() === 'week' ? 'Consumo por modelo na semana' : 'Consumo por modelo na sessão'), g, modelos(),
                p.subtitulo('Agentes do OpenBot'),
                ag.top.length ? p.lista(ag.top.map(a => [a.name, `${a.turns} turnos`, L.fmtTokens(a.tokens)])) : p.paragrafo('Sem uso nesta semana'),
                botoes(b)]));
        },
    };
}
