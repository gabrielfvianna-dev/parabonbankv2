// Tela "Contratar seguro": passo a passo, no modelo do Nubank e com o visual do Parabon.
//
// Abre pela oferta em "Seguros" (o produto vem junto: ?product=PHONE).
//   Passo 1 - Escolher: o que proteger e quanto (cobertura, plano, aparelho, beneficiários, endereço...).
//   Passo 2 - Conferir e contratar: o servidor devolve o preço (com IOF), as coberturas, a carência e
//             a franquia. A pessoa lê, marca o aceite e confirma com a senha. A 1ª mensalidade sai na hora.
//
// A tela NUNCA calcula preço: ela só mostra o que o servidor cotou. Na hora de contratar, o servidor
// recalcula tudo de novo pelas regras dele (mandar outro preço não adianta nada).
// Os valores de cobertura das listas abaixo são só as opções de escolha; quem confere é o servidor.

import { useLocalSearchParams, useRouter } from "expo-router";
import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import Icon from "../components/Icon";
import Button from "../components/Button";
import Input from "../components/Input";
import { PRODUCT_INFO, formatCurrency, moneyToApi, onlyMoney } from "../components/seguros";
import FaceButton from "../components/FaceButton";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";

const TEXTS = {
  LIFE: { title: "Seguro de vida", intro: "Um valor para quem você escolher, se algo acontecer com você." },
  PHONE: { title: "Seguro celular", intro: "Para o seu celular contra roubo e furto e, no Completo, quebra acidental." },
  CARD_PIX: { title: "Seguro cartão e Pix", intro: "Se te obrigarem a fazer Pix ou compras, ou se roubarem seu celular e usarem a conta." },
  BUSINESS: { title: "Seguro empresa", intro: "Protege o patrimônio da empresa: prédio, máquinas, estoque e danos a terceiros." },
};

// Opções de cobertura (o servidor confere se a escolhida existe).
const LIFE_COVERAGES = [20000, 50000, 100000, 200000];
const CARD_PIX_COVERAGES = { PF: [2000, 5000, 10000], PJ: [5000, 10000, 20000] };
const BUSINESS_EXTRAS = [
  { code: "ROUBO", name: "Roubo e furto de bens" },
  { code: "DANOS_ELETRICOS", name: "Danos elétricos" },
  { code: "RESPONSABILIDADE_CIVIL", name: "Danos a terceiros" },
];

export default function SeguroContratar() {
  const router = useRouter();
  const { product } = useLocalSearchParams();
  const texts = TEXTS[product];

  const [personType, setPersonType] = useState(null);
  const [step, setStep] = useState(1);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  // Escolhas do passo 1 (cada seguro usa só as suas).
  const [coverage, setCoverage] = useState(null);
  const [plan, setPlan] = useState("BASIC");
  const [beneficiaries, setBeneficiaries] = useState([]);
  const [deviceModel, setDeviceModel] = useState("");
  const [deviceValue, setDeviceValue] = useState("");
  const [imei, setImei] = useState("");
  const [patrimony, setPatrimony] = useState("");
  const [extras, setExtras] = useState([]);
  const [address, setAddress] = useState({ zipCode: "", street: "", number: "", city: "", state: "" });

  // Passo 2
  const [quote, setQuote] = useState(null);
  const [accepted, setAccepted] = useState(false);
  const [password, setPassword] = useState("");

  // O tipo de conta decide as faixas do seguro cartão e Pix.
  useEffect(() => {
    apiRequest("/api/seguros")
      .then((r) => setPersonType(r.personType))
      .catch((e) => setErrors({ general: e.message }));
  }, []);

  // O que vai para o servidor (simular e contratar mandam o mesmo).
  function request() {
    if (product === "LIFE") {
      return {
        product, plan, coverage,
        beneficiaries: beneficiaries.map((b) => ({ name: b.name, relationship: b.relationship, percent: Number(b.percent) })),
      };
    }
    if (product === "PHONE") return { product, plan, deviceModel, deviceValue: moneyToApi(deviceValue), imei };
    if (product === "CARD_PIX") return { product, coverage };
    return { product, coverage: moneyToApi(patrimony), coverages: extras, address };
  }

  // Passo 1 -> 2: o servidor cota (e aponta o campo errado, se houver).
  async function simulate() {
    try {
      setBusy(true);
      setErrors({});
      const result = await apiRequest("/api/seguros/simular", { method: "POST", body: JSON.stringify(request()) });
      setQuote(result.quote);
      setAccepted(false);
      setPassword("");
      setStep(2);
    } catch (e) {
      setErrors(e.errors || { general: e.message });
    } finally {
      setBusy(false);
    }
  }

  async function contract() {
    if (!accepted) return setErrors({ acceptTerms: "Leia e marque o aceite." });
    if (!password) return setErrors({ password: "Digite sua senha." });
    try {
      setBusy(true);
      setErrors({});
      const result = await apiRequest("/api/seguros/contratar", {
        method: "POST",
        body: JSON.stringify({ ...request(), acceptTerms: true, password }),
      });
      // Troca esta tela pelo detalhe da apólice nova (o "voltar" leva para a lista).
      router.replace({ pathname: "/seguro", params: { id: String(result.policy.id) } });
    } catch (e) {
      const fieldErrors = e.errors || {};
      // Erro de uma escolha do passo 1 (ex.: IMEI já segurado): volta para lá.
      if (Object.keys(fieldErrors).some((k) => !["password", "acceptTerms"].includes(k))) setStep(1);
      setErrors(Object.keys(fieldErrors).length ? fieldErrors : { general: e.message });
    } finally {
      setBusy(false);
    }
  }

  // ---------------------------------------------------------- beneficiários (vida)
  const addBeneficiary = () =>
    setBeneficiaries((list) => (list.length >= 5 ? list : [...list, { name: "", relationship: "", percent: "" }]));
  const updateBeneficiary = (i, field, value) =>
    setBeneficiaries((list) => list.map((b, j) => (j === i ? { ...b, [field]: value } : b)));
  const removeBeneficiary = (i) => setBeneficiaries((list) => list.filter((_, j) => j !== i));

  const toggleExtra = (code) =>
    setExtras((list) => (list.includes(code) ? list.filter((c) => c !== code) : [...list, code]));

  if (!texts) {
    return (
      <View style={[styles.container, styles.content]}>
        <Pressable onPress={() => router.back()}>
          <Text style={styles.back}>← Voltar</Text>
        </Pressable>
        <Text style={styles.text}>Seguro inválido.</Text>
      </View>
    );
  }

  // Chips de valor (escolha única).
  const chips = (values, selected, onSelect) => (
    <View style={styles.chips}>
      {values.map((v) => (
        <Pressable key={v} onPress={() => onSelect(v)} style={[styles.chip, selected === v && styles.chipOn]}>
          <Text style={[styles.chipText, selected === v && styles.chipTextOn]}>{formatCurrency(v).replace(",00", "")}</Text>
        </Pressable>
      ))}
    </View>
  );

  // Escolha de plano com explicação.
  const planPicker = (options) => (
    <View style={{ gap: theme.spacing.sm, marginBottom: theme.spacing.md }}>
      {options.map((o) => (
        <Pressable key={o.value} onPress={() => setPlan(o.value)} style={[styles.planCard, plan === o.value && styles.planCardOn]}>
          <View style={[styles.radio, plan === o.value && styles.radioOn]} />
          <View style={{ flex: 1 }}>
            <Text style={styles.planName}>{o.name}</Text>
            <Text style={styles.planText}>{o.text}</Text>
          </View>
        </Pressable>
      ))}
      {errors.plan ? <Text style={styles.error}>{errors.plan}</Text> : null}
    </View>
  );

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Voltar"
        onPress={() => (step === 2 ? setStep(1) : router.back())}
      >
        <Text style={styles.back}>← Voltar</Text>
      </Pressable>

      <Text style={styles.title}>{texts.title}</Text>
      <Text style={styles.subtitle}>{texts.intro}</Text>

      {/* Ilustração do seguro (unDraw, ver components/seguros.js) */}
      <View style={styles.art}>
        <Image source={PRODUCT_INFO[product].image} style={styles.artImage} contentFit="contain" />
      </View>

      {/* Passo X de 2 */}
      <View style={styles.progress}>
        {[1, 2].map((n) => (
          <View key={n} style={[styles.progressDot, n <= step && styles.progressDotOn]} />
        ))}
        <Text style={styles.progressText}>Passo {step} de 2</Text>
      </View>

      {!personType && !errors.general ? (
        <ActivityIndicator size="large" color={theme.colors.burgundy} />
      ) : step === 1 ? (
        <View style={styles.section}>
          {product === "LIFE" && (
            <>
              <Text style={styles.sectionTitle}>Quanto deixar para quem você ama?</Text>
              {chips(LIFE_COVERAGES, coverage, setCoverage)}
              {errors.coverage ? <Text style={styles.error}>{errors.coverage}</Text> : null}
              {planPicker([
                { value: "BASIC", name: "Básico", text: "Morte por qualquer causa (natural: carência de 90 dias)." },
                { value: "COMPLETE", name: "Completo", text: "Básico + invalidez permanente por acidente." },
              ])}

              <Text style={styles.label}>Beneficiários (opcional)</Text>
              <Text style={styles.help}>Sem ninguém, vale a lei: herdeiros legais. Com alguém, as partes somam 100%.</Text>
              {beneficiaries.map((b, i) => (
                <View key={i} style={styles.beneficiary}>
                  <Input label="Nome" value={b.name} onChangeText={(t) => updateBeneficiary(i, "name", t)} autoCapitalize="words" maxLength={80} />
                  <View style={{ flexDirection: "row", gap: theme.spacing.sm }}>
                    <View style={{ flex: 2 }}>
                      <Input label="Parentesco" value={b.relationship} onChangeText={(t) => updateBeneficiary(i, "relationship", t)} autoCapitalize="words" maxLength={30} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Input label="%" value={b.percent} onChangeText={(t) => updateBeneficiary(i, "percent", t.replace(/\D/g, "").slice(0, 3))} keyboardType="number-pad" />
                    </View>
                  </View>
                  <Pressable onPress={() => removeBeneficiary(i)}>
                    <Text style={styles.remove}>Remover</Text>
                  </Pressable>
                </View>
              ))}
              {errors.beneficiaries ? <Text style={styles.error}>{errors.beneficiaries}</Text> : null}
              {beneficiaries.length < 5 && (
                <Pressable onPress={addBeneficiary} style={styles.addRow}>
                  <Text style={styles.addText}>+ Adicionar beneficiário</Text>
                </Pressable>
              )}
            </>
          )}

          {product === "PHONE" && (
            <>
              <Text style={styles.sectionTitle}>Qual celular vamos proteger?</Text>
              <Input label="Modelo" value={deviceModel} onChangeText={setDeviceModel} autoCapitalize="words" error={errors.deviceModel} maxLength={40} />
              <Input
                label="Valor do aparelho (nota fiscal)"
                value={deviceValue}
                onChangeText={(t) => setDeviceValue(onlyMoney(t))}
                keyboardType="decimal-pad"
                error={errors.deviceValue}
              />
              <Input
                label="IMEI (disque *#06# no celular)"
                value={imei}
                onChangeText={(t) => setImei(t.replace(/\D/g, "").slice(0, 15))}
                keyboardType="number-pad"
                error={errors.imei}
                maxLength={15}
              />
              {planPicker([
                { value: "BASIC", name: "Básico", text: "Roubo e furto qualificado. Franquia de 20%." },
                { value: "COMPLETE", name: "Completo", text: "Básico + quebra acidental (franquia de 25%, carência de 30 dias)." },
              ])}
            </>
          )}

          {product === "CARD_PIX" && (
            <>
              <Text style={styles.sectionTitle}>Até quanto proteger?</Text>
              {chips(CARD_PIX_COVERAGES[personType] || [], coverage, setCoverage)}
              {errors.coverage ? <Text style={styles.error}>{errors.coverage}</Text> : null}
              <Text style={styles.help}>
                Cobre Pix, compras e saques feitos sob ameaça e transações com o celular roubado (até 48 h antes do aviso).
                Sem franquia e sem carência.
              </Text>
            </>
          )}

          {product === "BUSINESS" && (
            <>
              <Text style={styles.sectionTitle}>Quanto vale o patrimônio?</Text>
              <Input
                label="Valor do patrimônio (prédio, máquinas, estoque)"
                value={patrimony}
                onChangeText={(t) => setPatrimony(onlyMoney(t))}
                keyboardType="decimal-pad"
                error={errors.coverage}
              />
              <Text style={styles.label}>Coberturas</Text>
              <View style={styles.check}>
                <View style={[styles.box, styles.boxOn]}><Icon name="checkmark" size={14} color={theme.colors.white} /></View>
                <Text style={styles.checkText}>Incêndio, raio e explosão (sempre incluída)</Text>
              </View>
              {BUSINESS_EXTRAS.map((x) => (
                <Pressable key={x.code} onPress={() => toggleExtra(x.code)} style={styles.check}>
                  <View style={[styles.box, extras.includes(x.code) && styles.boxOn]}>
                    {extras.includes(x.code) && <Icon name="checkmark" size={14} color={theme.colors.white} />}
                  </View>
                  <Text style={styles.checkText}>{x.name}</Text>
                </Pressable>
              ))}

              <Text style={[styles.label, { marginTop: theme.spacing.md }]}>Endereço do estabelecimento</Text>
              <Input label="CEP" value={address.zipCode} onChangeText={(t) => setAddress({ ...address, zipCode: t.replace(/\D/g, "").slice(0, 8) })} keyboardType="number-pad" error={errors.zipCode} />
              <Input label="Rua" value={address.street} onChangeText={(t) => setAddress({ ...address, street: t })} autoCapitalize="words" error={errors.street} maxLength={80} />
              <View style={{ flexDirection: "row", gap: theme.spacing.sm }}>
                <View style={{ flex: 1 }}>
                  <Input label="Número" value={address.number} onChangeText={(t) => setAddress({ ...address, number: t })} error={errors.number} maxLength={10} />
                </View>
                <View style={{ flex: 1 }}>
                  <Input label="UF" value={address.state} onChangeText={(t) => setAddress({ ...address, state: t.toUpperCase().slice(0, 2) })} autoCapitalize="characters" error={errors.state} maxLength={2} />
                </View>
              </View>
              <Input label="Cidade" value={address.city} onChangeText={(t) => setAddress({ ...address, city: t })} autoCapitalize="words" error={errors.city} maxLength={60} />
            </>
          )}

          {errors.general || errors.product ? <Text style={styles.error}>{errors.general || errors.product}</Text> : null}
          <Button title="Ver preço" onPress={simulate} loading={busy} />
        </View>
      ) : (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Confira e contrate</Text>

          {/* Mensalidade em destaque, com a cor do seguro */}
          <View style={[styles.priceCard, { backgroundColor: PRODUCT_INFO[product].color }]}>
            <Text style={styles.priceLabel}>Mensalidade</Text>
            <Text style={styles.priceValue}>{formatCurrency(quote.monthlyTotal)}</Text>
            <Text style={styles.priceSub}>
              {formatCurrency(quote.monthlyNet)} + IOF {formatCurrency(quote.iof)} ({String(quote.iofRate).replace(".", ",")}%)
            </Text>
          </View>

          <Text style={styles.label}>Coberturas</Text>
          {quote.coverages.map((c) => (
            <View key={c.name} style={styles.lineRow}>
              <Text style={styles.lineLabel}>{c.name}</Text>
              <Text style={styles.lineValue}>{formatCurrency(c.amount)}</Text>
            </View>
          ))}
          <View style={styles.lineRow}>
            <Text style={styles.lineLabel}>Franquia</Text>
            <Text style={styles.lineValueSmall}>{quote.deductible}</Text>
          </View>
          <View style={styles.lineRow}>
            <Text style={styles.lineLabel}>Carência</Text>
            <Text style={styles.lineValueSmall}>{quote.waitingPeriods.join(" ")}</Text>
          </View>
          <View style={styles.lineRow}>
            <Text style={styles.lineLabel}>Como calculamos</Text>
            <Text style={styles.lineValueSmall}>{quote.rateSummary}</Text>
          </View>

          {/* Aceite: o resumo das condições que vão para a apólice */}
          <Pressable onPress={() => setAccepted(!accepted)} style={[styles.check, { marginTop: theme.spacing.md }]}>
            <View style={[styles.box, accepted && styles.boxOn]}>{accepted && <Icon name="checkmark" size={14} color={theme.colors.white} />}</View>
            <Text style={styles.checkText}>
              Li e aceito: a mensalidade sai da minha conta todo mês; sem pagamento a cobertura fica suspensa;
              posso cancelar quando quiser e, em até 7 dias, recebo tudo de volta.
            </Text>
          </Pressable>
          {errors.acceptTerms ? <Text style={styles.error}>{errors.acceptTerms}</Text> : null}

          <Input label="Sua senha" value={password} onChangeText={setPassword} secureTextEntry error={errors.password} />
          <FaceButton action="SEGURO" onToken={setPassword} />
          {errors.general ? <Text style={styles.error}>{errors.general}</Text> : null}
          <Button title={`Contratar por ${formatCurrency(quote.monthlyTotal)}/mês`} onPress={contract} loading={busy} />
        </View>
      )}
    </ScrollView>
  );
}

// Mesmos tamanhos e cores das telas Pix, Pagar e Meus cartões.
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.cream },
  content: { padding: theme.spacing.lg, paddingTop: 55, paddingBottom: 48 },
  back: { color: theme.colors.burgundy, fontSize: 16, fontWeight: "700", marginBottom: theme.spacing.lg },
  title: { color: theme.colors.burgundy, fontSize: 30, fontWeight: "700" },
  subtitle: { color: theme.colors.espresso, fontSize: 15, marginTop: 6, marginBottom: theme.spacing.lg },
  section: { backgroundColor: theme.colors.white, padding: theme.spacing.md, borderRadius: theme.radius.large },
  sectionTitle: { color: theme.colors.espresso, fontSize: 19, fontWeight: "700", marginBottom: theme.spacing.md },
  label: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700", marginBottom: 6 },
  help: { color: theme.colors.espresso, fontSize: 12, opacity: 0.75, marginBottom: theme.spacing.sm },
  text: { color: theme.colors.espresso, fontSize: 14 },
  error: { color: theme.colors.wine, fontSize: 13, marginBottom: theme.spacing.sm },

  art: { backgroundColor: theme.colors.white, borderRadius: theme.radius.large, alignItems: "center", paddingVertical: theme.spacing.md, marginBottom: theme.spacing.lg },
  artImage: { width: "80%", height: 150 },
  progress: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: theme.spacing.md },
  progressDot: { width: 22, height: 6, borderRadius: 3, backgroundColor: theme.colors.roseDust },
  progressDotOn: { backgroundColor: theme.colors.burgundy },
  progressText: { color: theme.colors.espresso, fontSize: 12, marginLeft: 6 },

  chips: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing.sm, marginBottom: theme.spacing.md },
  chip: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: theme.radius.pill, borderWidth: 1, borderColor: theme.colors.roseDust },
  chipOn: { backgroundColor: theme.colors.burgundy, borderColor: theme.colors.burgundy },
  chipText: { color: theme.colors.burgundy, fontWeight: "700" },
  chipTextOn: { color: theme.colors.white },

  planCard: {
    flexDirection: "row", alignItems: "center", gap: theme.spacing.md, padding: theme.spacing.md,
    borderRadius: theme.radius.medium, borderWidth: 1, borderColor: theme.colors.roseDust,
  },
  planCardOn: { borderColor: theme.colors.burgundy, backgroundColor: theme.colors.cream },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: theme.colors.roseDust },
  radioOn: { borderColor: theme.colors.burgundy, backgroundColor: theme.colors.burgundy },
  planName: { color: theme.colors.espresso, fontSize: 15, fontWeight: "700" },
  planText: { color: theme.colors.espresso, fontSize: 12, marginTop: 2 },

  beneficiary: { borderWidth: 1, borderColor: theme.colors.cream, borderRadius: theme.radius.medium, padding: theme.spacing.sm, marginBottom: theme.spacing.sm },
  remove: { color: theme.colors.wine, fontWeight: "700", textAlign: "right" },
  addRow: { paddingVertical: theme.spacing.sm, marginBottom: theme.spacing.md },
  addText: { color: theme.colors.burgundy, fontWeight: "700" },

  check: { flexDirection: "row", alignItems: "flex-start", gap: theme.spacing.sm, marginBottom: theme.spacing.sm },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: theme.colors.roseDust, alignItems: "center", justifyContent: "center" },
  boxOn: { backgroundColor: theme.colors.burgundy, borderColor: theme.colors.burgundy },
  boxMark: { color: theme.colors.white, fontWeight: "700", fontSize: 13 },
  checkText: { flex: 1, color: theme.colors.espresso, fontSize: 13 },

  priceCard: { borderRadius: 16, padding: theme.spacing.md, marginBottom: theme.spacing.md },
  priceLabel: { color: theme.colors.roseDust, fontSize: 12 },
  priceValue: { color: theme.colors.white, fontSize: 30, fontWeight: "700" },
  priceSub: { color: theme.colors.cream, fontSize: 12, marginTop: 2 },
  lineRow: { flexDirection: "row", justifyContent: "space-between", gap: 12, paddingVertical: 8, borderTopWidth: 1, borderTopColor: theme.colors.cream },
  lineLabel: { color: theme.colors.espresso, fontSize: 13, flex: 1 },
  lineValue: { color: theme.colors.burgundy, fontSize: 13, fontWeight: "700" },
  lineValueSmall: { color: theme.colors.espresso, fontSize: 12, flex: 1.4, textAlign: "right" },
});
