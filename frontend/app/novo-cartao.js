// Tela "Novo cartão": criar um cartão passo a passo, no modelo do Nubank e com o visual do Parabon.
//
// Abre pela linha "+ Criar ..." de cada grupo em "Meus cartões" (o tipo vem junto: ?type=VIRTUAL).
// Passos:
//   1. Funcionário (só no corporativo): nome e CPF de quem vai usar o cartão da empresa.
//   2. Limite: quanto deste cartão pode gastar. O máximo vem do servidor (calculado pelo banco);
//      a tela só deixa escolher abaixo dele, e o servidor confere de novo na hora de criar.
//   3. Confirmar: resumo + senha. Criou, abre direto o detalhe do cartão novo.
//
// Se o banco não libera limite agora (atraso, score baixo), a tela explica o motivo e não deixa seguir.

import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import Icon from "../components/Icon";
import Button from "../components/Button";
import Input from "../components/Input";
import { CARD_COLORS, TYPE_INFO, formatCpf, formatCurrency, onlyMoney } from "../components/cartoes";
import FaceButton from "../components/FaceButton";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";

// Textos de cada tipo, do jeito que a pessoa entende.
const TEXTS = {
  VIRTUAL: {
    title: "Novo cartão virtual",
    intro: "Para compras on-line e assinaturas. Ele usa o seu limite e vale por 5 anos. Se vazar, é só cancelar e criar outro.",
  },
  VIRTUAL_24H: {
    title: "Novo cartão temporário",
    intro: "Para uma compra em um site que você não conhece bem. Ele para de funcionar sozinho 24 horas depois de criado.",
  },
  CORPORATE: {
    title: "Cartão de funcionário",
    intro: "O cartão fica na conta da empresa e é usado pelo funcionário que você cadastrar. Ele fica como \"Cadastrado\" até a emissão.",
  },
};

export default function NovoCartao() {
  const router = useRouter();
  const { type } = useLocalSearchParams();
  const texts = TEXTS[type];

  const [info, setInfo] = useState(null); // GET /api/cartoes (limite do banco e tipos permitidos)
  const [loadError, setLoadError] = useState("");
  const [step, setStep] = useState(type === "CORPORATE" ? 1 : 2);

  const [holderName, setHolderName] = useState("");
  const [holderDocument, setHolderDocument] = useState("");
  const [limit, setLimit] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState({});
  const [sending, setSending] = useState(false);

  useEffect(() => {
    apiRequest("/api/cartoes")
      .then((result) => {
        setInfo(result);
        // Sugere metade do máximo; a pessoa pode mudar.
        const option = result.available.find((a) => a.type === type);
        if (option) setLimit(String(Math.floor(option.maxLimit / 2)).replace(".", ","));
      })
      .catch((e) => setLoadError(e.message));
  }, [type]);

  const option = info?.available.find((a) => a.type === type);
  const totalSteps = type === "CORPORATE" ? 3 : 2;
  const stepNumber = type === "CORPORATE" ? step : step - 1;
  const limitNumber = Number(limit.replace(/\./g, "").replace(",", ".")) || 0;

  // Passo 1 -> 2: confere o básico aqui (o servidor confere tudo de novo).
  function nextFromHolder() {
    const e = {};
    if (holderName.trim().length < 3) e.holderName = "Informe o nome do funcionário.";
    if (holderDocument.replace(/\D/g, "").length !== 11) e.holderDocument = "Informe o CPF do funcionário.";
    setErrors(e);
    if (!Object.keys(e).length) setStep(2);
  }

  // Passo 2 -> 3
  function nextFromLimit() {
    if (limitNumber <= 0) return setErrors({ limit: "Informe o limite do cartão." });
    if (limitNumber > option.maxLimit) {
      return setErrors({ limit: `O máximo para este cartão é ${formatCurrency(option.maxLimit)}.` });
    }
    setErrors({});
    setStep(3);
  }

  async function create() {
    if (!password) return setErrors({ password: "Digite sua senha." });
    try {
      setSending(true);
      setErrors({});
      const result = await apiRequest("/api/cartoes", {
        method: "POST",
        body: JSON.stringify({
          type,
          limit: String(limitNumber),
          password,
          ...(type === "CORPORATE" ? { holderName, holderDocument } : {}),
        }),
      });
      // Troca esta tela pelo detalhe do cartão novo (o "voltar" leva para a lista).
      router.replace({ pathname: "/cartao", params: { id: String(result.card.id) } });
    } catch (e) {
      // Erro de um campo volta para o passo dele; os outros aparecem na confirmação.
      if (e.errors?.holderName || e.errors?.holderDocument) setStep(1);
      else if (e.errors?.limit) setStep(2);
      setErrors(e.errors || { general: e.message });
    } finally {
      setSending(false);
    }
  }

  function back() {
    const first = type === "CORPORATE" ? 1 : 2;
    if (step > first) setStep(step - 1);
    else router.back();
  }

  // Tipo desconhecido no endereço: não monta formulário nenhum.
  if (!texts) {
    return (
      <View style={[styles.container, styles.content]}>
        <Pressable onPress={() => router.back()}>
          <Text style={styles.back}>← Voltar</Text>
        </Pressable>
        <Text style={styles.text}>Tipo de cartão inválido.</Text>
      </View>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Pressable accessibilityRole="button" accessibilityLabel="Voltar" onPress={back}>
        <Text style={styles.back}>← Voltar</Text>
      </Pressable>

      <Text style={styles.title}>{texts.title}</Text>
      <Text style={styles.subtitle}>{texts.intro}</Text>

      {!info ? (
        loadError ? (
          <View style={styles.section}>
            <Text style={styles.error}>{loadError}</Text>
          </View>
        ) : (
          <ActivityIndicator size="large" color={theme.colors.burgundy} />
        )
      ) : !info.creditLimit.available || !option ? (
        // O banco não libera limite agora: explica e não deixa seguir.
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Ainda não dá para criar</Text>
          <Text style={styles.text}>{info.creditLimit.reason || "Este cartão não está disponível para a sua conta."}</Text>
        </View>
      ) : (
        <>
          {/* Passo X de Y, com bolinhas */}
          <View style={styles.progress}>
            {Array.from({ length: totalSteps }).map((_, i) => (
              <View key={i} style={[styles.progressDot, i < stepNumber && styles.progressDotOn]} />
            ))}
            <Text style={styles.progressText}>Passo {stepNumber} de {totalSteps}</Text>
          </View>

          {step === 1 && (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Quem vai usar o cartão?</Text>
              <Input
                label="Nome do funcionário"
                value={holderName}
                onChangeText={setHolderName}
                autoCapitalize="words"
                error={errors.holderName}
                maxLength={80}
              />
              <Input
                label="CPF do funcionário"
                value={holderDocument}
                onChangeText={(t) => setHolderDocument(formatCpf(t))}
                keyboardType="number-pad"
                error={errors.holderDocument}
                maxLength={14}
              />
              <Button title="Continuar" onPress={nextFromHolder} />
            </View>
          )}

          {step === 2 && (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Quanto este cartão pode gastar?</Text>
              <Text style={styles.bigValue}>{formatCurrency(limitNumber)}</Text>
              <Text style={styles.text}>Você pode usar até {formatCurrency(option.maxLimit)} neste cartão.</Text>

              {/* Valores prontos: 25%, 50% e tudo */}
              <View style={styles.quickRow}>
                {[0.25, 0.5, 1].map((p) => {
                  const value = Math.floor(option.maxLimit * p);
                  const active = value === limitNumber;
                  return (
                    <Pressable
                      key={p}
                      onPress={() => setLimit(String(value).replace(".", ","))}
                      style={[styles.quick, active && styles.quickOn]}
                    >
                      <Text style={[styles.quickText, active && styles.quickTextOn]}>
                        {formatCurrency(value).replace(",00", "")}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Input
                label="Outro valor"
                value={limit}
                onChangeText={(t) => setLimit(onlyMoney(t))}
                keyboardType="decimal-pad"
                error={errors.limit}
              />
              <Button title="Continuar" onPress={nextFromLimit} />
            </View>
          )}

          {step === 3 && (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Confira e confirme</Text>

              {/* Resumo com a cor do tipo de cartão */}
              <View style={[styles.summaryCard, { backgroundColor: CARD_COLORS[type] }]}>
                <Text style={styles.summaryBrand}>PARABON</Text>
                <View style={styles.summaryTypeRow}>
                  <Icon name={TYPE_INFO[type].symbol} size={18} color={theme.colors.cream} />
                  <Text style={styles.summaryType}>{option.name}</Text>
                </View>
                {type === "CORPORATE" && <Text style={styles.summaryLine}>{holderName.trim()}</Text>}
                <Text style={styles.summaryLine}>Limite {formatCurrency(limitNumber)}</Text>
              </View>

              <Input
                label="Sua senha"
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                error={errors.password}
              />
              <FaceButton action="CARTAO" onToken={setPassword} />
              {errors.general ? <Text style={styles.error}>{errors.general}</Text> : null}
              <Button
                title={type === "CORPORATE" ? "Cadastrar na conta da empresa" : "Criar cartão"}
                onPress={create}
                loading={sending}
              />
            </View>
          )}
        </>
      )}
    </ScrollView>
  );
}

// Mesmos tamanhos e cores das telas Pix e Pagar.
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.cream },
  content: { padding: theme.spacing.lg, paddingTop: 55, paddingBottom: 48 },
  back: { color: theme.colors.burgundy, fontSize: 16, fontWeight: "700", marginBottom: theme.spacing.lg },
  title: { color: theme.colors.burgundy, fontSize: 30, fontWeight: "700" },
  subtitle: { color: theme.colors.espresso, fontSize: 15, marginTop: 6, marginBottom: theme.spacing.lg },
  section: { backgroundColor: theme.colors.white, padding: theme.spacing.md, borderRadius: theme.radius.large },
  sectionTitle: { color: theme.colors.espresso, fontSize: 19, fontWeight: "700", marginBottom: theme.spacing.md },
  text: { color: theme.colors.espresso, fontSize: 14 },
  error: { color: theme.colors.wine, fontSize: 14, marginBottom: theme.spacing.md },

  progress: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: theme.spacing.md },
  progressDot: { width: 22, height: 6, borderRadius: 3, backgroundColor: theme.colors.roseDust },
  progressDotOn: { backgroundColor: theme.colors.burgundy },
  progressText: { color: theme.colors.espresso, fontSize: 12, marginLeft: 6 },

  bigValue: { color: theme.colors.burgundy, fontSize: 32, fontWeight: "700", marginBottom: 4 },
  quickRow: { flexDirection: "row", gap: theme.spacing.sm, marginVertical: theme.spacing.md },
  quick: { flex: 1, alignItems: "center", paddingVertical: 8, borderRadius: theme.radius.pill, borderWidth: 1, borderColor: theme.colors.roseDust },
  quickOn: { backgroundColor: theme.colors.burgundy, borderColor: theme.colors.burgundy },
  quickText: { color: theme.colors.burgundy, fontSize: 13, fontWeight: "700" },
  quickTextOn: { color: theme.colors.white },

  summaryCard: { borderRadius: 16, padding: theme.spacing.md, marginBottom: theme.spacing.md, gap: 4 },
  summaryBrand: { color: theme.colors.cream, fontWeight: "700", letterSpacing: 3 },
  summaryTypeRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 },
  summaryType: { color: theme.colors.cream, fontSize: 15, fontWeight: "700" },
  summaryLine: { color: theme.colors.white, fontSize: 14 },
});
