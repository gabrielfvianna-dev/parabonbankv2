// Tela "Pegar emprestado": vitrine de crédito, como nos bancos.
//   Pessoa (CPF):   empréstimo pessoal e consignado CLT.
//   Empresa (CNPJ): capital de giro, Pronampe e antecipação de recebíveis (boletos).
//
// O limite é calculado pelo banco a partir do histórico da conta (a tela só mostra):
//   - quão bem paga, quanto ganha / fatura e o tempo de casa (e de empresa).
// As parcelas de todos os empréstimos juntos não passam de 30% da renda (ou do faturamento).
//
// Antes de contratar, a tela mostra o que a regulação exige (Res. CMN 3.517 e Decreto 6.306):
//   valor que cai na conta, IOF, valor financiado, parcela, taxa ao mês e ao ano,
//   CET (custo efetivo total) e o cronograma de cada parcela (juros, amortização, saldo).
// Contratar exige aceitar o contrato (CCB) e digitar a senha.
// Depois: pagar parcela (pessoal), quitar antes com desconto dos juros, desistir em até 7 dias
// e baixar o contrato em PDF.

import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import Icon from "../components/Icon";
import Button from "../components/Button";
import Input from "../components/Input";
import FaceButton from "../components/FaceButton";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";
import { shareBoletoPdf, shareContractPdf } from "../utils/boletoPdf";

const formatCurrency = (value) =>
  Number(value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// 2.99 -> "2,99%"
const formatPercent = (value) => `${Number(value).toFixed(2).replace(".", ",")}%`;
const formatRate = (rate) => `${formatPercent(rate)} ao mês`;

// Os produtos de crédito, como o servidor chama, com o que aparece no cartão da vitrine:
// tag = etiqueta de destaque; pitch = para que serve; symbol = ícone do cartão.
const TYPES = {
  PERSONAL: {
    title: "Empréstimo pessoal", tag: "Sem burocracia", symbol: "cash-outline",
    pitch: "Dinheiro para o que você precisar. Você paga cada parcela no app.",
    detail: "Você paga cada parcela no app.",
  },
  PAYROLL: {
    title: "Consignado CLT", tag: "Juros menores", symbol: "briefcase-outline",
    pitch: "Desconto direto da conta onde cai o salário. Por isso a taxa é mais baixa.",
    detail: "Desconto automático no vencimento.",
  },
  WORKING_CAPITAL: {
    title: "Capital de giro", tag: "Caixa da empresa", symbol: "trending-up-outline",
    pitch: "Para estoque, folha e contas do dia a dia. Até 3 meses sem pagar.",
    detail: "Débito automático na conta da empresa.",
  },
  PRONAMPE: {
    title: "Pronampe", tag: "Prazo longo", symbol: "star-outline",
    pitch: "Linha do governo para pequenas empresas: Selic + 6% ao ano, até 72x e 12 meses de carência.",
    detail: "Débito automático na conta da empresa.",
  },
  RECEIVABLES: {
    title: "Antecipação de recebíveis", tag: "Dinheiro hoje", symbol: "arrow-redo-outline",
    pitch: "Receba agora o valor dos boletos que seus clientes ainda vão pagar.",
    detail: "Cada boleto é debitado no próprio vencimento.",
  },
};

// Quais produtos cada tipo de conta vê, na ordem da vitrine.
const SHOWCASE = {
  PF: ["PERSONAL", "PAYROLL"],
  PJ: ["WORKING_CAPITAL", "PRONAMPE", "RECEIVABLES"],
};

// Meses -> "2 anos e 3 meses".
const formatMonths = (months) => {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const parts = [];
  if (years) parts.push(`${years} ${years === 1 ? "ano" : "anos"}`);
  if (rest || !years) parts.push(`${rest} ${rest === 1 ? "mês" : "meses"}`);
  return parts.join(" e ");
};

export default function Emprestimo() {
  const router = useRouter();

  const [credit, setCredit] = useState(null); // limite e fatores
  const [loans, setLoans] = useState([]); // meus empréstimos
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Pedido de crédito.
  const [type, setType] = useState(null);
  const [amount, setAmount] = useState("");
  const [installments, setInstallments] = useState("");
  const [gracePeriod, setGracePeriod] = useState(""); // carência (capital de giro e Pronampe)
  const [selectedBoletos, setSelectedBoletos] = useState([]); // antecipação: boletos escolhidos
  const [simulation, setSimulation] = useState(null);
  const [showSchedule, setShowSchedule] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  // Ação em um empréstimo já contratado: pagar parcela, quitar ou desistir.
  // { loanId, kind: "parcela" | "quitar" | "desistir", installment?, payoff? }
  const [action, setAction] = useState(null);
  const [actionPassword, setActionPassword] = useState("");

  const load = useCallback(async () => {
    try {
      setError("");
      const [limit, myLoans] = await Promise.all([
        apiRequest("/api/credito/limite"),
        apiRequest("/api/credito/emprestimos"),
      ]);
      setCredit(limit);
      setLoans(myLoans.loans || []);
    } catch (err) {
      setError(err.message || "Não foi possível carregar seu crédito.");
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // Qualquer mudança no pedido exige simular de novo (e aceitar de novo).
  function resetSimulation() {
    setSimulation(null);
    setShowSchedule(false);
    setAccepted(false);
    setPassword("");
  }

  function chooseType(newType) {
    setType(newType);
    // Antecipação: começa com todos os boletos disponíveis marcados.
    setSelectedBoletos(newType === "RECEIVABLES" ? (credit.receivables?.boletos || []).map((b) => b.id) : []);
    resetSimulation();
  }

  // Marca ou desmarca um boleto para antecipar.
  function toggleBoleto(id) {
    setSelectedBoletos((current) => (current.includes(id) ? current.filter((x) => x !== id) : [...current, id]));
    resetSimulation();
  }

  function changeAmount(value) {
    setAmount(value);
    resetSimulation();
  }

  function changeInstallments(value) {
    setInstallments(value.replace(/\D/g, "").slice(0, 2));
    resetSimulation();
  }

  function changeGracePeriod(value) {
    setGracePeriod(value.replace(/\D/g, "").slice(0, 1));
    resetSimulation();
  }

  // Antecipação manda só os boletos escolhidos; os outros produtos, valor, parcelas e carência.
  const requestBody = () =>
    type === "RECEIVABLES"
      ? { type, boletoIds: selectedBoletos }
      : {
          type,
          amount: amount.replace(",", "."),
          installments: Number(installments),
          gracePeriod: Number(gracePeriod || 0),
        };

  async function simulate() {
    try {
      setBusy(true);
      const result = await apiRequest("/api/credito/simular", {
        method: "POST",
        body: JSON.stringify(requestBody()),
      });
      setSimulation(result.simulation);
      setAccepted(false);
    } catch (err) {
      Alert.alert("Não deu para simular", err.message);
    } finally {
      setBusy(false);
    }
  }

  async function contract() {
    if (!accepted) {
      Alert.alert("Contrato", "Leia e aceite as condições do contrato para continuar.");
      return;
    }
    if (!password) {
      Alert.alert("Senha necessária", "Digite sua senha para contratar.");
      return;
    }
    try {
      setBusy(true);
      const result = await apiRequest("/api/credito/contratar", {
        method: "POST",
        body: JSON.stringify({ ...requestBody(), acceptTerms: true, password }),
      });
      Alert.alert("Empréstimo contratado", result.message);
      setType(null);
      setAmount("");
      setInstallments("");
      setGracePeriod("");
      resetSimulation();
      await load();
    } catch (err) {
      Alert.alert("Não foi possível contratar", err.message);
    } finally {
      setBusy(false);
    }
  }

  // ------------------------------------------------------------ ações em empréstimos

  function startAction(loanId, kind, extra = {}) {
    setAction({ loanId, kind, ...extra });
    setActionPassword("");
  }

  // Quitar: primeiro mostra quanto fica hoje, com o desconto dos juros futuros.
  async function startPayoff(loan) {
    try {
      setBusy(true);
      const result = await apiRequest(`/api/credito/emprestimos/${loan.id}/quitacao`);
      startAction(loan.id, "quitar", { payoff: result.payoff });
    } catch (err) {
      Alert.alert("Erro", err.message);
    } finally {
      setBusy(false);
    }
  }

  async function confirmAction() {
    if (!actionPassword) {
      Alert.alert("Senha necessária", "Digite sua senha para confirmar.");
      return;
    }
    const endpoints = {
      parcela: () => `/api/credito/parcelas/${action.installment.id}/pagar`,
      quitar: () => `/api/credito/emprestimos/${action.loanId}/quitar`,
      desistir: () => `/api/credito/emprestimos/${action.loanId}/desistir`,
    };
    try {
      setBusy(true);
      const result = await apiRequest(endpoints[action.kind](), {
        method: "POST",
        body: JSON.stringify({ password: actionPassword }),
      });
      Alert.alert("Pronto", result.message);
      setAction(null);
      setActionPassword("");
      await load();
    } catch (err) {
      Alert.alert("Não foi possível concluir", err.message);
    } finally {
      setBusy(false);
    }
  }

  // ------------------------------------------------------------ partes da tela

  // Linha "rótulo ........ valor".
  function row(label, value, strong = false) {
    return (
      <View key={label} style={styles.row}>
        <Text style={styles.rowLabel}>{label}</Text>
        <Text style={[styles.rowValue, strong && styles.rowStrong]}>{value}</Text>
      </View>
    );
  }

  // Cartão da vitrine: ícone, etiqueta, nome, limite em destaque e as condições principais.
  function renderOffer(key, offer) {
    const info = TYPES[key];
    const selected = type === key;
    const light = selected && styles.offerTextSelected;
    const bullets = [];
    if (offer.available) {
      if (key === "RECEIVABLES") {
        const count = credit.receivables.boletos.length;
        bullets.push(`Desconto de ${formatPercent(offer.monthlyRate)} ao mês, pelos dias até cada vencimento`);
        bullets.push(`${count} ${count === 1 ? "boleto disponível" : "boletos disponíveis"} para antecipar`);
      } else {
        bullets.push(
          key === "PRONAMPE" && credit.pronampe.yearlyContractRate
            ? `Selic + 6% = ${formatPercent(credit.pronampe.yearlyContractRate)} ao ano (${formatPercent(offer.monthlyRate)} ao mês)`
            : `Juros de ${formatRate(offer.monthlyRate)}`
        );
        bullets.push(`De ${offer.minInstallments} a ${offer.maxInstallments} parcelas`);
        if (offer.maxGracePeriod) bullets.push(`Até ${offer.maxGracePeriod} ${offer.maxGracePeriod === 1 ? "mês" : "meses"} de carência`);
      }
      bullets.push(info.detail);
    }

    return (
      <Pressable
        key={key}
        disabled={!offer.available}
        onPress={() => chooseType(key)}
        style={[styles.offer, selected && styles.offerSelected, !offer.available && styles.offerDisabled]}
      >
        <View style={styles.offerTop}>
          <View style={[styles.offerIcon, selected && styles.offerIconSelected]}>
            <Icon name={info.symbol} size={22} />
          </View>
          <Text style={[styles.offerTag, selected && styles.offerTagSelected]}>{info.tag}</Text>
        </View>
        <Text style={[styles.offerTitle, light]}>{info.title}</Text>
        <Text style={[styles.offerPitch, light]}>{info.pitch}</Text>
        {offer.available ? (
          <>
            <Text style={[styles.offerLimit, light]}>
              {key === "RECEIVABLES" ? `${formatCurrency(offer.limit)} em boletos` : `Até ${formatCurrency(offer.limit)}`}
            </Text>
            {bullets.map((text) => (
              <Text key={text} style={[styles.offerBullet, light]}>• {text}</Text>
            ))}
            <Text style={[styles.offerCta, light]}>{selected ? "Escolhido" : "Toque para simular"}</Text>
          </>
        ) : (
          <Text style={styles.offerReason}>{offer.reason}</Text>
        )}
      </Pressable>
    );
  }

  // Quadro de confirmação (senha) para pagar parcela, quitar ou desistir.
  function renderActionBox(loan) {
    if (!action || action.loanId !== loan.id) return null;
    const texts = {
      parcela: `Pagar a ${action.installment?.number}ª parcela de ${formatCurrency(action.installment?.amount)}.`,
      quitar: action.payoff
        ? `Quitar hoje: ${formatCurrency(action.payoff.total)} (sem desconto seria ${formatCurrency(action.payoff.withoutDiscount)}; você economiza ${formatCurrency(action.payoff.discount)} de juros).`
        : "",
      desistir: `Desistir do empréstimo (arrependimento em até 7 dias): devolve ${formatCurrency(loan.amount)} e o contrato é cancelado, sem juros nem IOF.`,
    };
    return (
      <View key={`acao-${loan.id}-${action.kind}`} style={styles.actionBox}>
        <Text style={styles.actionText}>{texts[action.kind]}</Text>
        {action.kind === "parcela" && action.installment?.status === "ATRASADA" && (
          <Text style={styles.late}>Parcela atrasada: entram multa de 2% e juros de 1% ao mês.</Text>
        )}
        <Input
          label="Sua senha"
          value={actionPassword}
          onChangeText={setActionPassword}
          placeholder="Digite sua senha"
          secureTextEntry
        />
        <FaceButton action="EMPRESTIMO" onToken={setActionPassword} />
        <Button title="Confirmar" onPress={confirmAction} loading={busy} disabled={busy} />
        <Pressable onPress={() => setAction(null)} style={styles.linkButton}>
          <Text style={styles.linkText}>Voltar</Text>
        </Pressable>
      </View>
    );
  }

  function statusText(loan) {
    if (loan.status === "PAGO") return "Quitado";
    if (loan.status === "CANCELADO") return "Cancelado (desistência)";
    return loan.installments.some((i) => i.status === "ATRASADA") ? "Com atraso" : "Em dia";
  }

  function renderLoan(loan) {
    const next = loan.installments.find((item) => item.status === "ABERTA" || item.status === "ATRASADA");
    const active = loan.status === "CONTRATADO";
    const hasLate = loan.installments.some((i) => i.status === "ATRASADA");

    return (
      <View key={`emprestimo-${loan.id}`} style={styles.loan}>
        <View style={styles.loanHeader}>
          <Text style={styles.loanTitle}>{TYPES[loan.type].title}</Text>
          <Text style={[styles.loanStatus, hasLate && styles.late]}>{statusText(loan)}</Text>
        </View>
        <Text style={styles.loanAmount}>{formatCurrency(loan.amount)}</Text>
        <Text style={styles.detail}>
          {loan.paidInstallments} de {loan.totalInstallments} parcelas pagas
          {active ? ` · faltam ${formatCurrency(loan.remaining)}` : ""}
        </Text>
        <Text style={styles.detail}>
          {loan.totalInstallments}x de {formatCurrency(loan.installmentValue)} · {formatRate(loan.monthlyRate)}
          {loan.cetMonthly !== null ? ` · CET ${formatPercent(loan.cetMonthly)} a.m.` : ""}
        </Text>

        {/* Parcelas */}
        {/* Carnê: cada parcela com a situação e o boleto dela (PDF). */}
        {loan.installments.map((item) => (
          <View key={`parcela-${item.id}`} style={styles.installment}>
            <Text style={styles.installmentText}>
              {item.number}ª · vence {item.dueDate} · {formatCurrency(item.amount)}
            </Text>
            <View style={styles.installmentRight}>
              <Text
                style={[
                  styles.installmentStatus,
                  item.status === "PAGA" && styles.paid,
                  item.status === "ATRASADA" && styles.late,
                ]}
              >
                {item.status === "PAGA"
                  ? `Paga ${item.paidAt}`
                  : item.status === "ATRASADA"
                    ? "Atrasada"
                    : item.status === "CANCELADA"
                      ? "Cancelada"
                      : loan.automaticDebit
                        ? "Débito programado"
                        : "Aberta"}
              </Text>
              {item.boleto && (
                <Pressable onPress={() => shareBoletoPdf(item.boleto.digitableLine)} hitSlop={6}>
                  <Text style={styles.boletoLink}>Boleto</Text>
                </Pressable>
              )}
            </View>
          </View>
        ))}

        {active && next && loan.automaticDebit && (
          <Text style={styles.note}>
            A {next.number}ª parcela será debitada automaticamente em {next.dueDate}. O boleto dela já está emitido
            e fica pago com o débito.
          </Text>
        )}
        {/* Débito automático: dá para pagar a próxima parcela antes (é o mesmo que pagar o boleto dela). */}
        {active && next && loan.automaticDebit && !action && (
          <Pressable onPress={() => startAction(loan.id, "parcela", { installment: next })} style={styles.linkButton}>
            <Text style={styles.linkTextMain}>Pagar a {next.number}ª parcela agora</Text>
          </Pressable>
        )}

        {/* Ações do empréstimo */}
        {active && !action && (
          <View style={styles.loanActions}>
            {next && !loan.automaticDebit && (
              <Button
                title={`Pagar ${next.number}ª parcela (${formatCurrency(next.amount)})`}
                onPress={() => startAction(loan.id, "parcela", { installment: next })}
              />
            )}
            {loan.canPayOff && (
              <Pressable onPress={() => startPayoff(loan)} style={styles.linkButton}>
                <Text style={styles.linkTextMain}>Quitar antecipadamente (com desconto)</Text>
              </Pressable>
            )}
            {loan.canWithdraw && (
              <Pressable onPress={() => startAction(loan.id, "desistir")} style={styles.linkButton}>
                <Text style={styles.linkText}>Desistir (até 7 dias)</Text>
              </Pressable>
            )}
          </View>
        )}
        {renderActionBox(loan)}

        <Pressable onPress={() => shareContractPdf(loan.id)} style={styles.linkButton}>
          <Text style={styles.linkTextMain}>Contrato (PDF)</Text>
        </Pressable>
      </View>
    );
  }

  // ------------------------------------------------------------ tela

  const isCompany = credit?.personType === "PJ";
  const offers = credit
    ? {
        PERSONAL: credit.personal,
        PAYROLL: credit.payroll,
        WORKING_CAPITAL: credit.workingCapital,
        PRONAMPE: credit.pronampe,
        RECEIVABLES: credit.receivables,
      }
    : {};
  const offer = type ? offers[type] : null;
  const isReceivables = type === "RECEIVABLES";
  const boletos = credit?.receivables?.boletos || [];
  const selectedTotal = boletos.filter((b) => selectedBoletos.includes(b.id)).reduce((s, b) => s + b.amount, 0);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Pressable onPress={() => router.back()}>
        <Text style={styles.back}>← Voltar</Text>
      </Pressable>

      <Text style={styles.title}>Pegar emprestado</Text>
      <Text style={styles.subtitle}>Seu limite é calculado pelo seu histórico no Parabon Bank.</Text>

      {loading ? (
        <ActivityIndicator size="large" color={theme.colors.burgundy} />
      ) : error ? (
        <View style={styles.section}>
          <Text style={styles.error}>{error}</Text>
          <Button title="Tentar novamente" variant="secondary" onPress={load} />
        </View>
      ) : (
        <>
          {/* Score */}
          <View style={styles.scoreCard}>
            <Text style={styles.scoreLabel}>Seu score</Text>
            <Text style={styles.scoreValue}>{credit.score}</Text>
            <Text style={styles.scoreBand}>{credit.scoreBandName}</Text>
          </View>

          {/* Como o limite foi calculado */}
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Como calculamos</Text>
            {isCompany ? (
              // Empresa: faturamento dos últimos 6 meses, regularidade das vendas e idade do CNPJ.
              <>
                {row("Faturamento médio (últimos 6 meses)", formatCurrency(credit.factors.monthlyRevenue))}
                {row("Meses com vendas", `${credit.factors.monthsWithSales} de 6`)}
                {row("Tempo de empresa (CNPJ)", formatMonths(credit.factors.companyAgeMonths))}
              </>
            ) : (
              <>
                {row("Quanto entra por mês (média de 3 meses)", formatCurrency(credit.factors.monthlyIncome))}
                {credit.factors.cltSalary !== null && row("Salário CLT identificado", formatCurrency(credit.factors.cltSalary))}
              </>
            )}
            {row("Tempo de conta no Parabon", formatMonths(credit.factors.monthsAsClient))}
            {row("Pagamentos em dia", String(credit.factors.paidOnTime))}
            {row("Pagos com atraso", String(credit.factors.paidLate))}
            {row("Em atraso agora", String(credit.factors.overdueNow))}
            {row("Parcelas que já paga por mês", formatCurrency(credit.factors.committedPerMonth))}
            {row(
              isCompany ? "Ainda cabe por mês (30% do faturamento)" : "Ainda cabe por mês (30% da renda)",
              formatCurrency(credit.factors.freeMarginPerMonth)
            )}
          </View>

          {/* Vitrine: empresa vê capital de giro, Pronampe e antecipação; pessoa vê pessoal e consignado */}
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>{isCompany ? "Crédito para a sua empresa" : "Escolha o crédito"}</Text>
            {SHOWCASE[isCompany ? "PJ" : "PF"].map((key) => renderOffer(key, offers[key]))}
          </View>

          {/* Pedido, simulação completa e contratação */}
          {type && (
            <View key={`pedido-${type}`} style={styles.section}>
              <Text style={styles.sectionTitle}>{TYPES[type].title}</Text>
              {isReceivables ? (
                // Antecipação: a empresa marca os boletos; o valor e as datas vêm deles.
                <View>
                  <Text style={styles.helper}>Marque os boletos que você quer receber hoje:</Text>
                  {boletos.map((b) => {
                    const checked = selectedBoletos.includes(b.id);
                    return (
                      <Pressable key={`boleto-${b.id}`} onPress={() => toggleBoleto(b.id)} style={styles.boletoRow}>
                        <View style={[styles.checkbox, checked && styles.checkboxOn]}>
                          {checked && <Icon name="checkmark" size={14} color={theme.colors.white} />}
                        </View>
                        <View style={styles.boletoInfo}>
                          <Text style={styles.boletoPayer}>{b.payer}</Text>
                          <Text style={styles.boletoDetail}>vence {b.dueDate} · {b.code}</Text>
                        </View>
                        <Text style={styles.boletoAmount}>{formatCurrency(b.amount)}</Text>
                      </Pressable>
                    );
                  })}
                  {row("Total dos boletos marcados", formatCurrency(selectedTotal), true)}
                  <View style={styles.gap} />
                </View>
              ) : (
              <>
              <Input
                label="Quanto você quer receber na conta"
                value={amount}
                onChangeText={changeAmount}
                placeholder={`Até ${formatCurrency(offer.limit)}`}
                keyboardType="decimal-pad"
              />
              <Input
                label="Em quantas parcelas"
                value={installments}
                onChangeText={changeInstallments}
                placeholder={`De ${offer.minInstallments} a ${offer.maxInstallments}`}
                keyboardType="numeric"
              />
              {/* Carência: meses sem pagar no começo (juros do período entram no saldo) */}
              {offer.maxGracePeriod > 0 && (
                <Input
                  label={`Carência: meses sem pagar (0 a ${offer.maxGracePeriod})`}
                  value={gracePeriod}
                  onChangeText={changeGracePeriod}
                  placeholder="0"
                  keyboardType="numeric"
                />
              )}
              </>
              )}
              <Button
                title="Simular"
                variant="secondary"
                onPress={simulate}
                loading={busy && !simulation}
                disabled={busy || (isReceivables ? selectedBoletos.length === 0 : !amount || !installments)}
              />

              {simulation && (
                <View style={styles.simulation}>
                  <Text style={styles.simTitle}>Resumo antes de contratar</Text>
                  {simulation.type === "RECEIVABLES" ? (
                    // Antecipação: valor de face dos boletos, desconto, IOF e o que cai na conta hoje.
                    <>
                      {row("Valor dos boletos", formatCurrency(simulation.total))}
                      {row("Desconto (pelos dias até cada vencimento)", `− ${formatCurrency(simulation.discount)}`)}
                      {row("IOF", `− ${formatCurrency(simulation.iof)}`)}
                      {row("Valor que cai na sua conta hoje", formatCurrency(simulation.amount), true)}
                      {row("Taxa de desconto", `${formatPercent(simulation.monthlyRate)} ao mês`)}
                      {row("CET (custo efetivo total)", `${formatPercent(simulation.cetMonthly)} ao mês · ${formatPercent(simulation.cetYearly)} ao ano`, true)}
                      {row("Débitos na conta", `${simulation.installments} (um em cada vencimento, de ${simulation.firstDueDate} a ${simulation.lastDueDate})`)}
                    </>
                  ) : (
                    <>
                      {row("Valor que cai na sua conta", formatCurrency(simulation.amount), true)}
                      {row("IOF (imposto, financiado junto)", formatCurrency(simulation.iof))}
                      {row("Valor financiado", formatCurrency(simulation.financed))}
                      {simulation.gracePeriod > 0 &&
                        row("Carência", `${simulation.gracePeriod} ${simulation.gracePeriod === 1 ? "mês" : "meses"} sem pagar`)}
                      {row("Parcelas", `${simulation.installments}x de ${formatCurrency(simulation.installmentValue)}`, true)}
                      {row("Taxa de juros", `${formatPercent(simulation.monthlyRate)} ao mês · ${formatPercent(simulation.yearlyRate)} ao ano`)}
                      {row("CET (custo efetivo total)", `${formatPercent(simulation.cetMonthly)} ao mês · ${formatPercent(simulation.cetYearly)} ao ano`, true)}
                      {row("Total de juros", formatCurrency(simulation.interest))}
                      {row("Total a pagar", formatCurrency(simulation.total), true)}
                      {row("Vencimentos", `${simulation.firstDueDate} a ${simulation.lastDueDate}`)}
                    </>
                  )}

                  {/* Cronograma: juros, amortização e saldo de cada parcela */}
                  <Pressable onPress={() => setShowSchedule(!showSchedule)} style={styles.linkButton}>
                    <Text style={styles.linkTextMain}>{showSchedule ? "Esconder parcelas" : "Ver todas as parcelas"}</Text>
                  </Pressable>
                  {showSchedule && (
                    <View style={styles.schedule}>
                      <View style={styles.scheduleRow}>
                        <Text style={[styles.scheduleCell, styles.scheduleHead]}>Nº</Text>
                        <Text style={[styles.scheduleCellWide, styles.scheduleHead]}>Vencimento</Text>
                        <Text style={[styles.scheduleCellWide, styles.scheduleHead]}>Juros</Text>
                        <Text style={[styles.scheduleCellWide, styles.scheduleHead]}>Amortiza</Text>
                        <Text style={[styles.scheduleCellWide, styles.scheduleHead]}>Saldo</Text>
                      </View>
                      {simulation.schedule.map((line) => (
                        <View key={`linha-${line.number}`} style={styles.scheduleRow}>
                          <Text style={styles.scheduleCell}>{line.number}</Text>
                          <Text style={styles.scheduleCellWide}>{line.dueDate}</Text>
                          <Text style={styles.scheduleCellWide}>{formatCurrency(line.interest)}</Text>
                          <Text style={styles.scheduleCellWide}>{formatCurrency(line.amortization)}</Text>
                          <Text style={styles.scheduleCellWide}>{formatCurrency(line.balance)}</Text>
                        </View>
                      ))}
                    </View>
                  )}

                  {/* Aceite do contrato (CCB) */}
                  <Pressable onPress={() => setAccepted(!accepted)} style={styles.acceptRow}>
                    <View style={[styles.checkbox, accepted && styles.checkboxOn]}>
                      {accepted && <Icon name="checkmark" size={14} color={theme.colors.white} />}
                    </View>
                    <Text style={styles.acceptText}>
                      Li e aceito as condições do contrato (Cédula de Crédito Bancário): valores, IOF, CET,
                      multa de 2% e juros de 1% ao mês em caso de atraso, quitação antecipada com desconto e
                      direito de desistir em até 7 dias.
                    </Text>
                  </Pressable>

                  <Input
                    label="Sua senha para contratar"
                    value={password}
                    onChangeText={setPassword}
                    placeholder="Digite sua senha"
                    secureTextEntry
                  />
                  <FaceButton action="EMPRESTIMO" onToken={setPassword} />
                  <Button title="Contratar" onPress={contract} loading={busy} disabled={busy || !accepted} />
                </View>
              )}
            </View>
          )}

          {/* Meus empréstimos */}
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Meus empréstimos</Text>
            {loans.length === 0 ? <Text style={styles.empty}>Você ainda não tem empréstimos.</Text> : loans.map(renderLoan)}
          </View>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.cream },
  content: { padding: theme.spacing.lg, paddingTop: 55 },

  back: { color: theme.colors.burgundy, fontSize: 16, fontWeight: "700", marginBottom: theme.spacing.lg },
  title: { color: theme.colors.burgundy, fontSize: 30, fontWeight: "700" },
  subtitle: { color: theme.colors.espresso, fontSize: 15, marginTop: 6, marginBottom: theme.spacing.lg },

  // Cartão vinho do score, no estilo do cartão de saldo.
  scoreCard: {
    backgroundColor: theme.colors.burgundy,
    borderRadius: theme.radius.large,
    padding: theme.spacing.lg,
    alignItems: "center",
    marginBottom: theme.spacing.lg,
  },
  scoreLabel: { color: theme.colors.cream, fontSize: theme.fontSize.small },
  scoreValue: { color: theme.colors.white, fontSize: 44, fontWeight: "700", marginTop: theme.spacing.xs },
  scoreBand: { color: theme.colors.roseDust, fontSize: theme.fontSize.medium, fontWeight: "700" },

  section: {
    backgroundColor: theme.colors.white,
    padding: theme.spacing.md,
    borderRadius: theme.radius.large,
    marginBottom: theme.spacing.lg,
  },
  sectionTitle: { color: theme.colors.espresso, fontSize: 19, fontWeight: "700", marginBottom: theme.spacing.md },

  // Linha "rótulo ... valor".
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: theme.spacing.sm,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.cream,
  },
  rowLabel: { flex: 1, color: theme.colors.espresso, fontSize: 14 },
  rowValue: { color: theme.colors.burgundy, fontSize: 14, fontWeight: "700", textAlign: "right", flexShrink: 1 },
  rowStrong: { fontSize: 15 },

  // Cartão de produto da vitrine.
  offer: {
    borderWidth: 1,
    borderColor: theme.colors.roseDust,
    borderRadius: theme.radius.large,
    backgroundColor: theme.colors.cream,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.md,
  },
  offerSelected: { backgroundColor: theme.colors.burgundy, borderColor: theme.colors.burgundy },
  offerDisabled: { opacity: 0.65 },
  // Linha de cima: ícone redondo + etiqueta de destaque.
  offerTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: theme.spacing.sm },
  offerIcon: {
    width: 40,
    height: 40,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  offerIconSelected: { backgroundColor: theme.colors.cream },
  offerSymbol: { color: theme.colors.burgundy, fontSize: 20, fontWeight: "700" },
  offerTag: {
    color: theme.colors.burgundy,
    backgroundColor: theme.colors.white,
    fontSize: 11,
    fontWeight: "700",
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 3,
    borderRadius: theme.radius.pill,
    overflow: "hidden",
  },
  offerTagSelected: { backgroundColor: theme.colors.roseDust },
  offerTitle: { color: theme.colors.espresso, fontSize: 18, fontWeight: "700" },
  offerPitch: { color: theme.colors.espresso, fontSize: 13, marginTop: 2, lineHeight: 18 },
  offerLimit: { color: theme.colors.burgundy, fontSize: 24, fontWeight: "700", marginVertical: theme.spacing.sm },
  offerBullet: { color: theme.colors.espresso, fontSize: 13, marginTop: 2 },
  offerCta: { color: theme.colors.burgundy, fontSize: 13, fontWeight: "700", marginTop: theme.spacing.sm, textAlign: "right" },
  offerDetail: { color: theme.colors.espresso, fontSize: 13, marginTop: 2 },
  offerTextSelected: { color: theme.colors.white },
  offerReason: { color: theme.colors.wine, fontSize: 13, marginTop: theme.spacing.sm },

  // Antecipação: lista de boletos para marcar.
  helper: { color: theme.colors.espresso, fontSize: 14, marginBottom: theme.spacing.sm },
  boletoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.cream,
  },
  boletoInfo: { flex: 1 },
  boletoPayer: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
  boletoDetail: { color: theme.colors.espresso, fontSize: 11, opacity: 0.7 },
  boletoAmount: { color: theme.colors.burgundy, fontSize: 14, fontWeight: "700" },
  gap: { height: theme.spacing.md },

  simulation: { marginTop: theme.spacing.md },
  simTitle: { color: theme.colors.burgundy, fontSize: 16, fontWeight: "700", marginBottom: theme.spacing.sm },

  // Cronograma em tabela compacta.
  schedule: {
    backgroundColor: theme.colors.cream,
    borderRadius: theme.radius.small,
    padding: theme.spacing.sm,
    marginBottom: theme.spacing.md,
  },
  scheduleRow: { flexDirection: "row", paddingVertical: 3 },
  scheduleCell: { width: 24, fontSize: 11, color: theme.colors.espresso },
  scheduleCellWide: { flex: 1, fontSize: 11, color: theme.colors.espresso, textAlign: "right" },
  scheduleHead: { fontWeight: "700", color: theme.colors.burgundy },

  // Aceite do contrato.
  acceptRow: { flexDirection: "row", alignItems: "flex-start", marginVertical: theme.spacing.md, gap: theme.spacing.sm },
  checkbox: {
    width: 24,
    height: 24,
    borderWidth: 1,
    borderColor: theme.colors.roseDust,
    borderRadius: theme.radius.small,
    backgroundColor: theme.colors.white,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 2,
  },
  checkboxOn: { backgroundColor: theme.colors.burgundy, borderColor: theme.colors.burgundy },
  checkmark: { color: theme.colors.white, fontWeight: "700" },
  acceptText: { flex: 1, color: theme.colors.espresso, fontSize: 13, lineHeight: 19 },

  empty: { color: theme.colors.espresso, fontSize: 14 },
  error: { color: theme.colors.wine, marginBottom: theme.spacing.md },

  // Um empréstimo na lista.
  loan: {
    backgroundColor: theme.colors.cream,
    borderRadius: theme.radius.medium,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.md,
  },
  loanHeader: { flexDirection: "row", justifyContent: "space-between" },
  loanTitle: { color: theme.colors.espresso, fontSize: 15, fontWeight: "700" },
  loanStatus: { color: theme.colors.espresso, fontSize: 12 },
  loanAmount: { color: theme.colors.burgundy, fontSize: 22, fontWeight: "700", marginTop: theme.spacing.xs },
  loanActions: { marginTop: theme.spacing.md },
  detail: { color: theme.colors.espresso, fontSize: 13, marginTop: theme.spacing.xs },

  installment: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 4, gap: theme.spacing.sm },
  installmentText: { flex: 1, color: theme.colors.espresso, fontSize: 12 },
  installmentStatus: { color: theme.colors.espresso, fontSize: 12, fontWeight: "700" },
  // Situação + link do boleto, lado a lado.
  installmentRight: { flexDirection: "row", alignItems: "center", gap: theme.spacing.sm },
  boletoLink: { color: theme.colors.burgundy, fontSize: 12, fontWeight: "700", textDecorationLine: "underline" },
  paid: { color: "#247A45" },
  late: { color: theme.colors.wine },
  note: { color: theme.colors.burgundy, fontSize: 13, marginTop: theme.spacing.sm },

  // Quadro de confirmação com senha.
  actionBox: {
    backgroundColor: theme.colors.white,
    borderRadius: theme.radius.medium,
    padding: theme.spacing.md,
    marginTop: theme.spacing.md,
  },
  actionText: { color: theme.colors.espresso, fontSize: 14, marginBottom: theme.spacing.md, lineHeight: 20 },

  linkButton: { alignSelf: "center", paddingVertical: theme.spacing.sm },
  linkText: { color: theme.colors.wine, fontWeight: "700", textDecorationLine: "underline" },
  linkTextMain: { color: theme.colors.burgundy, fontWeight: "700", textDecorationLine: "underline" },
});
