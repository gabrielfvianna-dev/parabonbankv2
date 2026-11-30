// Tela "Extrato" (abre por "Retirar extrato" na tela Conta).
//
// Tudo o que dá para fazer com o extrato, num lugar só:
//   - Período: 7, 15, 30, 60 e 90 dias, este mês, mês passado, 6 meses, 1 ano ou datas livres (até 1 ano).
//   - Filtros: entradas/saídas, categorias (Pix, boletos, cartão, empréstimos, seguros, depósitos, outros),
//     etiqueta do contexto (Trabalho, Casa, Família...), busca por texto (nome, descrição, identificador e a
//     sua anotação), faixa de valor e ordem (recentes/antigas).
//   - Em cada movimentação: dar contexto (etiqueta + anotação) e contestar as saídas.
//   - Resumo: saldo no início e no fim, entradas, saídas, resultado, quantidade, maior entrada e maior saída.
//   - Gráfico de entradas x saídas por categoria.
//   - Movimentações por dia, com entradas, saídas e o saldo ao fim de cada dia. Toque abre o detalhe
//     e o comprovante em PDF.
//   - Exportar: PDF oficial (com código de autenticação), planilha (CSV, abre no Excel/Sheets) e resumo em texto.
// Os números vêm do servidor (que também aplica os filtros); a tela só mostra.
// Aberto com ?company=ID: é o extrato da EMPRESA visto pelo dono (somente leitura, mesmos relatórios).

import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from "react-native";

import Button from "../components/Button";
import Icon from "../components/Icon";
import Input from "../components/Input";
import { TransactionRow, TransactionSheet } from "../components/Movimentacao";
import { STATEMENT_CATEGORIES, formatCurrency, formatDateInput, moneyToApi, onlyMoney, toApiDate } from "../components/financas";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";
import { shareStatementPdf } from "../utils/boletoPdf";

const VERDE = "#247A45";

// Atalhos de período: cada um vira um "de" e "até" na hora.
function presetRange(key) {
  const hoje = new Date();
  const dias = (n) => new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - n);
  switch (key) {
    case "7": return [dias(6), hoje];
    case "15": return [dias(14), hoje];
    case "60": return [dias(59), hoje];
    case "90": return [dias(89), hoje];
    case "MONTH": return [new Date(hoje.getFullYear(), hoje.getMonth(), 1), hoje];
    case "LAST_MONTH": return [new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1), new Date(hoje.getFullYear(), hoje.getMonth(), 0)];
    case "6M": return [new Date(hoje.getFullYear(), hoje.getMonth() - 6, hoje.getDate() + 1), hoje];
    case "1Y": return [new Date(hoje.getFullYear() - 1, hoje.getMonth(), hoje.getDate() + 1), hoje];
    default: return [dias(29), hoje];
  }
}

const PRESETS = [
  { key: "7", label: "7 dias" }, { key: "15", label: "15 dias" }, { key: "30", label: "30 dias" },
  { key: "60", label: "60 dias" }, { key: "90", label: "90 dias" }, { key: "MONTH", label: "Este mês" },
  { key: "LAST_MONTH", label: "Mês passado" }, { key: "6M", label: "6 meses" }, { key: "1Y", label: "1 ano" },
  { key: "CUSTOM", label: "Escolher datas" },
];

export default function Extrato() {
  const router = useRouter();
  const { company, companyName } = useLocalSearchParams();
  const basePath = company ? `/api/empresas/${company}/extrato` : "/api/extrato";

  // Filtros
  const [preset, setPreset] = useState("30");
  const [from, setFrom] = useState(toApiDate(presetRange("30")[0]));
  const [to, setTo] = useState(toApiDate(presetRange("30")[1]));
  const [direction, setDirection] = useState("ALL");
  const [categories, setCategories] = useState([]);
  const [tags, setTags] = useState([]);
  const [search, setSearch] = useState("");
  const [min, setMin] = useState("");
  const [max, setMax] = useState("");
  const [order, setOrder] = useState("NEWEST");
  const [moreFilters, setMoreFilters] = useState(false);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [item, setItem] = useState(null);
  const [pdfBusy, setPdfBusy] = useState(false);

  // Os mesmos filtros vão para a lista, para o PDF e para a planilha.
  const filters = useCallback(() => ({
    from, to, direction, order, search: search.trim(),
    categories: categories.join(","),
    tags: tags.join(","),
    min: min ? moneyToApi(min) : "",
    max: max ? moneyToApi(max) : "",
  }), [from, to, direction, order, search, categories, tags, min, max]);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const q = Object.entries(filters()).filter(([, v]) => v !== "" && v !== null)
        .map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
      setData(await apiRequest(`${basePath}?${q}`));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [filters]);

  // Recarrega quando muda período, sentido, categorias ou ordem (busca e valores: no botão "Aplicar").
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, direction, categories, tags, order]);

  function choosePreset(key) {
    setPreset(key);
    if (key === "CUSTOM") return;
    const [d1, d2] = presetRange(key);
    setFrom(toApiDate(d1));
    setTo(toApiDate(d2));
  }

  const toggleTag = (t) => setTags((list) => (list.includes(t) ? list.filter((x) => x !== t) : [...list, t]));
  const toggleCategory = (c) =>
    setCategories((list) => (list.includes(c) ? list.filter((x) => x !== c) : [...list, c]));

  async function exportPdf() {
    setPdfBusy(true);
    await shareStatementPdf(filters(), company);
    setPdfBusy(false);
  }

  // Planilha CSV (ponto e vírgula e vírgula decimal: abre certinho no Excel em português).
  async function exportCsv() {
    const linhas = [["Data", "Hora", "Tipo", "Categoria", "Descrição", "Entrada/Saída", "Valor", "Saldo depois", "Identificador"]];
    data.days.forEach((d) => d.items.forEach((i) => linhas.push([
      d.date, i.dateTime.slice(11, 16), i.title, i.categoryName, i.description || "",
      i.direction === "IN" ? "Entrada" : "Saída",
      (i.direction === "IN" ? 1 : -1) * i.amount, i.balanceAfter, i.identifier || "",
    ].map((v) => (typeof v === "number" ? v.toFixed(2).replace(".", ",") : `"${String(v).replace(/"/g, '""')}"`)))));
    await Share.share({ title: `Extrato ${data.period.from} a ${data.period.to}`, message: linhas.map((l) => l.join(";")).join("\n") });
  }

  async function shareSummary() {
    const s = data.summary;
    await Share.share({
      message: [
        `Extrato Parabon Bank · ${data.period.from} a ${data.period.to}`,
        `Saldo inicial: ${formatCurrency(s.openingBalance)}`,
        `Entradas: ${formatCurrency(s.in)}`,
        `Saídas: ${formatCurrency(s.out)}`,
        `Resultado: ${formatCurrency(s.net)}`,
        `Saldo final: ${formatCurrency(s.closingBalance)}`,
        `${s.count} movimentação(ões)`,
      ].join("\n"),
    });
  }

  const s = data?.summary;
  const maxBar = data ? Math.max(1, ...data.byCategory.map((c) => Math.max(c.in, c.out))) : 1;
  const filtering = direction !== "ALL" || categories.length > 0 || tags.length > 0 || search.trim() || min || max;

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" accessibilityLabel="Voltar" onPress={() => router.back()}>
          <Text style={styles.back}>← Voltar</Text>
        </Pressable>
        <Text style={styles.title}>Extrato</Text>
        {company ? <Text style={styles.companyTag}>{companyName || "Empresa"} · somente leitura</Text> : null}
        <Text style={styles.subtitle}>
          {data ? `Agência ${data.account.agency} · Conta ${data.account.number}` : "Sua conta, do jeito que você quiser."}
        </Text>

        {/* Período */}
        <Text style={styles.label}>Período</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
          {PRESETS.map((p) => (
            <Pressable key={p.key} onPress={() => choosePreset(p.key)} style={[styles.chip, preset === p.key && styles.chipOn]}>
              <Text style={[styles.chipText, preset === p.key && styles.chipTextOn]}>{p.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
        {preset === "CUSTOM" && (
          <View style={styles.dates}>
            <View style={{ flex: 1 }}>
              <Input label="De (DD-MM-AAAA)" value={from} onChangeText={(t) => setFrom(formatDateInput(t))} keyboardType="number-pad" maxLength={10} />
            </View>
            <View style={{ flex: 1 }}>
              <Input label="Até (DD-MM-AAAA)" value={to} onChangeText={(t) => setTo(formatDateInput(t))} keyboardType="number-pad" maxLength={10} />
            </View>
          </View>
        )}

        {/* Entradas / saídas */}
        <View style={styles.tabs}>
          {[{ k: "ALL", t: "Tudo" }, { k: "IN", t: "Entradas" }, { k: "OUT", t: "Saídas" }].map((x) => (
            <Pressable key={x.k} onPress={() => setDirection(x.k)} style={[styles.tab, direction === x.k && styles.tabOn]}>
              <Text style={[styles.tabText, direction === x.k && styles.tabTextOn]}>{x.t}</Text>
            </Pressable>
          ))}
        </View>

        {/* Categorias */}
        {data && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
            {data.categoriesAvailable.map((c) => {
              const on = categories.includes(c.code);
              return (
                <Pressable key={c.code} onPress={() => toggleCategory(c.code)} style={[styles.catChip, on && styles.chipOn]}>
                  <Icon name={STATEMENT_CATEGORIES[c.code].icon} size={14} color={on ? theme.colors.white : theme.colors.burgundy} />
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{c.name}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}

        {/* Busca */}
        <View style={styles.searchBox}>
          <Icon name="search-outline" size={18} />
          <TextInput
            style={styles.searchInput}
            value={search}
            onChangeText={setSearch}
            onSubmitEditing={load}
            placeholder="Buscar por nome, descrição ou identificador"
            placeholderTextColor="#8A8A8A"
            returnKeyType="search"
          />
        </View>

        {/* Mais filtros */}
        <Pressable onPress={() => setMoreFilters(!moreFilters)} style={styles.moreToggle}>
          <Icon name="filter-outline" size={16} />
          <Text style={styles.moreText}>{moreFilters ? "Menos filtros" : "Mais filtros (valor e ordem)"}</Text>
        </Pressable>
        {moreFilters && (
          <View style={styles.section}>
            <View style={styles.dates}>
              <View style={{ flex: 1 }}>
                <Input label="Valor mínimo" value={min} onChangeText={(t) => setMin(onlyMoney(t))} keyboardType="decimal-pad" />
              </View>
              <View style={{ flex: 1 }}>
                <Input label="Valor máximo" value={max} onChangeText={(t) => setMax(onlyMoney(t))} keyboardType="decimal-pad" />
              </View>
            </View>
            {/* Etiquetas do contexto */}
            {data && (
              <>
                <Text style={styles.label}>Etiqueta</Text>
                <View style={styles.tagWrap}>
                  {data.tagsAvailable.map((t) => (
                    <Pressable key={t.code} onPress={() => toggleTag(t.code)} style={[styles.tagChip, tags.includes(t.code) && styles.chipOn]}>
                      <Text style={[styles.chipText, tags.includes(t.code) && styles.chipTextOn]}>{t.name}</Text>
                    </Pressable>
                  ))}
                </View>
              </>
            )}
            <View style={styles.tabs}>
              {[{ k: "NEWEST", t: "Mais recentes" }, { k: "OLDEST", t: "Mais antigas" }].map((x) => (
                <Pressable key={x.k} onPress={() => setOrder(x.k)} style={[styles.tab, order === x.k && styles.tabOn]}>
                  <Text style={[styles.tabText, order === x.k && styles.tabTextOn]}>{x.t}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}
        <Button title="Aplicar filtros" variant="secondary" onPress={load} loading={loading && Boolean(data)} />

        {error ? <Text style={styles.error}>{error}</Text> : null}

        {loading && !data ? (
          <ActivityIndicator size="large" color={theme.colors.burgundy} style={{ marginTop: 20 }} />
        ) : data ? (
          <>
            {/* Resumo */}
            <Text style={[styles.groupTitle, { marginTop: theme.spacing.lg }]}>
              {data.period.from} a {data.period.to} ({data.period.days} dias)
            </Text>
            <View style={styles.cards}>
              <SummaryCard label="Saldo inicial" value={formatCurrency(s.openingBalance)} />
              <SummaryCard label="Saldo final" value={formatCurrency(s.closingBalance)} />
            </View>
            <View style={styles.cards}>
              <SummaryCard label="Entradas" value={formatCurrency(s.in)} color={VERDE} />
              <SummaryCard label="Saídas" value={formatCurrency(s.out)} color={theme.colors.wine} />
            </View>
            <View style={styles.section}>
              <View style={styles.rowBetween}>
                <Text style={styles.sectionTitle}>Resultado do período</Text>
                <Text style={[styles.net, { color: s.net >= 0 ? VERDE : theme.colors.wine }]}>
                  {s.net >= 0 ? "+" : "-"} {formatCurrency(Math.abs(s.net))}
                </Text>
              </View>
              <Text style={styles.muted}>{s.count} movimentação(ões) no período</Text>
              {s.biggestIn && <Text style={styles.muted}>Maior entrada: {formatCurrency(s.biggestIn.amount)} · {s.biggestIn.title}</Text>}
              {s.biggestOut && <Text style={styles.muted}>Maior saída: {formatCurrency(s.biggestOut.amount)} · {s.biggestOut.title}</Text>}
              {s.truncated && <Text style={styles.error}>Período com muitas movimentações: mostradas as 3.000 primeiras.</Text>}
            </View>

            {/* Gráfico por categoria */}
            {data.byCategory.length > 0 && (
              <>
                <Text style={styles.groupTitle}>Entradas e saídas por categoria</Text>
                <View style={styles.section}>
                  {data.byCategory.map((c) => (
                    <View key={c.category} style={styles.chartRow}>
                      <View style={styles.chartLabel}>
                        <Icon name={STATEMENT_CATEGORIES[c.category].icon} size={16} />
                        <Text style={styles.chartName}>{c.name}</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <View style={styles.barLine}>
                          <View style={[styles.bar, { width: `${(c.in / maxBar) * 100}%`, backgroundColor: VERDE }]} />
                          <Text style={styles.barValue}>{formatCurrency(c.in)}</Text>
                        </View>
                        <View style={styles.barLine}>
                          <View style={[styles.bar, { width: `${(c.out / maxBar) * 100}%`, backgroundColor: theme.colors.wine }]} />
                          <Text style={styles.barValue}>{formatCurrency(c.out)}</Text>
                        </View>
                      </View>
                    </View>
                  ))}
                  <View style={styles.legend}>
                    <View style={[styles.legendDot, { backgroundColor: VERDE }]} /><Text style={styles.muted}>Entradas</Text>
                    <View style={[styles.legendDot, { backgroundColor: theme.colors.wine, marginLeft: 12 }]} /><Text style={styles.muted}>Saídas</Text>
                  </View>
                </View>
              </>
            )}

            {/* Exportar */}
            <View style={styles.actions}>
              <ActionButton icon="document-text-outline" label="PDF" loading={pdfBusy} onPress={exportPdf} />
              <ActionButton icon="download-outline" label="Planilha" onPress={exportCsv} />
              <ActionButton icon="share-outline" label="Resumo" onPress={shareSummary} />
            </View>

            {/* Movimentações por dia */}
            <Text style={styles.groupTitle}>
              Movimentações{filtering ? ` filtradas: ${data.filtered.count}` : ""}
            </Text>
            {filtering && (
              <Text style={styles.filterNote}>
                Nos filtros: entradas {formatCurrency(data.filtered.in)} · saídas {formatCurrency(data.filtered.out)}
              </Text>
            )}
            {data.days.length === 0 ? (
              <View style={styles.section}>
                <Text style={styles.muted}>Nenhuma movimentação com esses filtros.</Text>
              </View>
            ) : (
              data.days.map((d) => (
                <View key={d.day} style={styles.section}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.dayTitle}>{d.date}</Text>
                    <Text style={styles.muted}>Saldo do dia {formatCurrency(d.endBalance)}</Text>
                  </View>
                  <Text style={styles.muted}>
                    {d.in > 0 ? `Entrou ${formatCurrency(d.in)}` : ""}{d.in > 0 && d.out > 0 ? " · " : ""}{d.out > 0 ? `Saiu ${formatCurrency(d.out)}` : ""}
                  </Text>
                  {d.items.map((it) => <TransactionRow key={it.id} item={it} onPress={setItem} />)}
                </View>
              ))
            )}
          </>
        ) : null}
      </ScrollView>
      <TransactionSheet item={item} onClose={() => setItem(null)} onChanged={load} readOnly={Boolean(company)} />
    </View>
  );
}

function SummaryCard({ label, value, color }) {
  return (
    <View style={styles.card}>
      <Text style={styles.cardLabel}>{label}</Text>
      <Text style={[styles.cardValue, color && { color }]}>{value}</Text>
    </View>
  );
}

function ActionButton({ icon, label, onPress, loading }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} disabled={loading} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
      <View style={styles.actionCircle}>
        {loading ? <ActivityIndicator color={theme.colors.burgundy} /> : <Icon name={icon} size={22} />}
      </View>
      <Text style={styles.actionLabel}>{label}</Text>
    </Pressable>
  );
}

// Mesmos tamanhos e cores das outras telas do app.
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.cream },
  content: { padding: theme.spacing.lg, paddingTop: 55, paddingBottom: 48 },
  back: { color: theme.colors.burgundy, fontSize: 16, fontWeight: "700", marginBottom: theme.spacing.lg },
  title: { color: theme.colors.burgundy, fontSize: 30, fontWeight: "700" },
  subtitle: { color: theme.colors.espresso, fontSize: 15, marginTop: 6, marginBottom: theme.spacing.lg },
  companyTag: { color: theme.colors.burgundy, fontSize: 13, fontWeight: "700", marginTop: 4 },
  label: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700", marginBottom: 6 },
  section: { backgroundColor: theme.colors.white, padding: theme.spacing.md, borderRadius: theme.radius.large, marginBottom: theme.spacing.md },
  sectionTitle: { color: theme.colors.espresso, fontSize: 15, fontWeight: "700" },
  groupTitle: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700", marginBottom: theme.spacing.sm, opacity: 0.7 },
  muted: { color: theme.colors.espresso, fontSize: 12, opacity: 0.75, marginTop: 2 },
  error: { color: theme.colors.wine, fontSize: 13, marginVertical: 8 },
  pressed: { opacity: 0.7 },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },

  chipsRow: { gap: theme.spacing.sm, paddingBottom: theme.spacing.md },
  chip: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: theme.radius.pill, backgroundColor: theme.colors.white },
  catChip: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 8, paddingHorizontal: 12, borderRadius: theme.radius.pill, backgroundColor: theme.colors.white },
  chipOn: { backgroundColor: theme.colors.burgundy },
  chipText: { color: theme.colors.burgundy, fontWeight: "700", fontSize: 13 },
  chipTextOn: { color: theme.colors.white },
  dates: { flexDirection: "row", gap: theme.spacing.sm },
  tagWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: theme.spacing.md },
  tagChip: { paddingVertical: 6, paddingHorizontal: 10, borderRadius: theme.radius.pill, backgroundColor: theme.colors.cream },

  tabs: { flexDirection: "row", backgroundColor: theme.colors.white, borderRadius: theme.radius.pill, padding: 4, marginBottom: theme.spacing.md },
  tab: { flex: 1, alignItems: "center", paddingVertical: 9, borderRadius: theme.radius.pill },
  tabOn: { backgroundColor: theme.colors.burgundy },
  tabText: { color: theme.colors.burgundy, fontWeight: "700", fontSize: 13 },
  tabTextOn: { color: theme.colors.white },

  searchBox: {
    flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: theme.colors.white,
    borderRadius: theme.radius.large, paddingHorizontal: theme.spacing.md, marginBottom: theme.spacing.sm,
  },
  searchInput: { flex: 1, paddingVertical: 12, color: theme.colors.espresso, fontSize: 14 },
  moreToggle: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 8, marginBottom: theme.spacing.sm },
  moreText: { color: theme.colors.burgundy, fontWeight: "700", fontSize: 13 },

  cards: { flexDirection: "row", gap: theme.spacing.sm, marginBottom: theme.spacing.sm },
  card: { flex: 1, backgroundColor: theme.colors.white, borderRadius: theme.radius.large, padding: theme.spacing.md },
  cardLabel: { color: theme.colors.espresso, fontSize: 12, opacity: 0.75 },
  cardValue: { color: theme.colors.espresso, fontSize: 17, fontWeight: "700", marginTop: 4 },
  net: { fontSize: 18, fontWeight: "700" },

  chartRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 6 },
  chartLabel: { width: 100, flexDirection: "row", alignItems: "center", gap: 6 },
  chartName: { color: theme.colors.espresso, fontSize: 12, fontWeight: "700" },
  barLine: { flexDirection: "row", alignItems: "center", gap: 6, marginVertical: 2 },
  bar: { height: 8, borderRadius: 4, minWidth: 2 },
  barValue: { color: theme.colors.espresso, fontSize: 10, opacity: 0.8 },
  legend: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 8 },
  legendDot: { width: 10, height: 10, borderRadius: 5 },

  actions: { flexDirection: "row", justifyContent: "space-around", marginVertical: theme.spacing.md },
  action: { alignItems: "center", width: 90 },
  actionCircle: { width: 54, height: 54, borderRadius: 27, backgroundColor: theme.colors.white, alignItems: "center", justifyContent: "center", marginBottom: 6 },
  actionLabel: { color: theme.colors.espresso, fontSize: 12, fontWeight: "500" },

  filterNote: { color: theme.colors.burgundy, fontSize: 12, fontWeight: "700", marginBottom: theme.spacing.sm },
  dayTitle: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
});
