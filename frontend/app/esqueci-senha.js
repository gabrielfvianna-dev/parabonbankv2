// Tela "Esqueci minha senha".
//
// Funciona em duas etapas, para ter certeza de que é a própria pessoa:
//   1. Ela confirma CPF (ou CNPJ, se a conta for empresarial), data de nascimento
//      (ou de abertura da empresa), e-mail e telefone do cadastro.
//      Se tudo bater, o banco manda um código de 6 dígitos para o e-mail cadastrado.
//   2. Ela digita o código e escolhe a senha nova.
// Depois disso, todas as sessões abertas caem e ela volta para o login.

import { useRouter } from "expo-router";
import { useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { apiRequest } from "../services/api";

import Button from "../components/Button";
import Input from "../components/Input";
import theme from "../constants/theme";
import { formatCNPJ, normalizeCNPJ } from "../utils/documentos";

// Mantém somente os números (telefone, data e código).
const onlyNumbers = (value) => value.replace(/\D/g, "");

// Coloca os pontos e o traço no CPF enquanto a pessoa digita: 000.000.000-00.
const formatCPF = (value) => {
  const digits = onlyNumbers(value).slice(0, 11);
  return digits
    .replace(/(\d{3})(\d)/, "$1.$2")
    .replace(/(\d{3})(\d)/, "$1.$2")
    .replace(/(\d{3})(\d{1,2})$/, "$1-$2");
};

// Um campo só para CPF ou CNPJ: até 11 números vira máscara de CPF;
// mais que isso (ou com letra, no CNPJ novo) vira máscara de CNPJ.
const formatDocument = (value) => {
  const clean = normalizeCNPJ(value).replace(/[^0-9A-Z]/g, "");
  const looksLikeCPF = clean.length <= 11 && /^\d*$/.test(clean);
  return looksLikeCPF ? formatCPF(clean) : formatCNPJ(clean);
};

// Coloca os traços na data enquanto a pessoa digita: DD-MM-AAAA (mesmo formato do cadastro).
const formatBirthDate = (value) => {
  const digits = onlyNumbers(value).slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}-${digits.slice(2)}`;
  return `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
};

// Formata o telefone com DDD: (00) 00000-0000.
const formatPhone = (value) => {
  const digits = onlyNumbers(value).slice(0, 11);
  if (digits.length <= 2) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
};

export default function EsqueciSenha() {
  // Permite voltar para o login no final.
  const router = useRouter();

  // Em qual etapa a pessoa está: "dados" (etapa 1) ou "codigo" (etapa 2).
  const [step, setStep] = useState("dados");
  const [loading, setLoading] = useState(false);

  // Etapa 1: dados do cadastro.
  const [cpf, setCpf] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");

  // Etapa 2: código recebido por e-mail e a senha nova.
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  // Etapa 1: manda os dados. O banco responde sempre a mesma coisa,
  // para não revelar a ninguém se aquele CPF tem conta ou qual dado estava errado.
  const handleRequestCode = async () => {
    try {
      setLoading(true);

      const result = await apiRequest("/api/auth/senha/esqueci", {
        method: "POST",
        body: JSON.stringify({
          document: normalizeCNPJ(cpf), // CPF ou CNPJ, sem pontuação
          birthDate,
          email: email.trim(),
          phone: onlyNumbers(phone),
        }),
      });

      Alert.alert("Verifique seu e-mail", result.message);
      setStep("codigo");
    } catch (error) {
      Alert.alert("Não foi possível continuar", error.message);
    } finally {
      setLoading(false);
    }
  };

  // Etapa 2: confere o código e grava a senha nova.
  const handleResetPassword = async () => {
    try {
      setLoading(true);

      const result = await apiRequest("/api/auth/senha/redefinir", {
        method: "POST",
        body: JSON.stringify({
          document: normalizeCNPJ(cpf),
          code: onlyNumbers(code),
          password,
          confirmPassword,
        }),
      });

      // Deu certo: avisa e leva de volta para o login com a senha nova.
      Alert.alert("Senha alterada", result.message, [
        { text: "Ir para o login", onPress: () => router.replace("/login") },
      ]);
    } catch (error) {
      Alert.alert("Não foi possível alterar a senha", error.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScrollView
      contentContainerStyle={styles.container}
      keyboardShouldPersistTaps="handled"
    >
      {/* Identidade visual do Parabon Bank */}
      <View style={styles.brandContainer}>
        <Text style={styles.brand}>PARABON</Text>
        <Text style={styles.bank}>BANK</Text>
      </View>

      {/* Título e explicação de cada etapa */}
      <View style={styles.headerContainer}>
        <Text style={styles.title}>Esqueci minha senha</Text>

        <Text style={styles.subtitle}>
          {step === "dados"
            ? "Confirme os dados do seu cadastro. Vamos enviar um código para o seu e-mail."
            : "Digite o código que chegou no seu e-mail e escolha uma senha nova."}
        </Text>
      </View>

      {step === "dados" ? (
        // Etapa 1: dados que só o dono da conta conhece juntos.
        // A "key" diferente em cada etapa faz o app criar campos novos ao trocar de etapa.
        // Sem ela, o Android reaproveitava o campo numérico da data como "Nova senha"
        // e a senha aparecia sem esconder, com o teclado em maiúsculas.
        <View key="etapa-dados" style={styles.formContainer}>
          {/* Teclado de texto (e não numérico): o CNPJ novo pode ter letras. */}
          <Input
            label="CPF ou CNPJ"
            value={cpf}
            onChangeText={(value) => setCpf(formatDocument(value))}
            placeholder="CPF ou CNPJ da conta"
            autoCapitalize="characters"
          />

          <Input
            label="Data de nascimento ou de abertura da empresa"
            value={birthDate}
            onChangeText={(value) => setBirthDate(formatBirthDate(value))}
            placeholder="DD-MM-AAAA"
            keyboardType="numeric"
          />

          <Input
            label="E-mail do cadastro"
            value={email}
            onChangeText={setEmail}
            placeholder="seuemail@exemplo.com"
            keyboardType="email-address"
          />

          <Input
            label="Telefone do cadastro"
            value={phone}
            onChangeText={(value) => setPhone(formatPhone(value))}
            placeholder="(00) 00000-0000"
            keyboardType="phone-pad"
          />

          <Button
            title="Enviar código"
            onPress={handleRequestCode}
            loading={loading}
            disabled={loading}
          />
        </View>
      ) : (
        // Etapa 2: código do e-mail e senha nova (com olhinho para conferir).
        <View key="etapa-codigo" style={styles.formContainer}>
          <Input
            label="Código recebido por e-mail"
            value={code}
            onChangeText={(value) => setCode(onlyNumbers(value).slice(0, 6))}
            placeholder="000000"
            keyboardType="numeric"
            maxLength={6}
          />

          <Input
            label="Nova senha"
            value={password}
            onChangeText={setPassword}
            placeholder="Mínimo de 8 caracteres"
            secureTextEntry
          />

          <Input
            label="Confirme a nova senha"
            value={confirmPassword}
            onChangeText={setConfirmPassword}
            placeholder="Digite a senha novamente"
            secureTextEntry
          />

          <Button
            title="Alterar senha"
            onPress={handleResetPassword}
            loading={loading}
            disabled={loading}
          />

          {/* Caso o e-mail não tenha chegado, dá para pedir outro código */}
          <Pressable
            onPress={() => setStep("dados")}
            style={styles.linkButton}
            hitSlop={8}
          >
            <Text style={styles.linkText}>Não recebi o código</Text>
          </Pressable>
        </View>
      )}

      {/* Volta para o login sem alterar nada */}
      <View style={styles.backContainer}>
        <Button
          title="Voltar para o login"
          variant="secondary"
          onPress={() => router.replace("/login")}
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  // Container principal da tela (mesmo visual do login).
  container: {
    flexGrow: 1,
    backgroundColor: theme.colors.cream,
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.xl,
    justifyContent: "center",
  },

  // Área que contém o nome da instituição.
  brandContainer: {
    alignItems: "center",
    marginBottom: theme.spacing.xl,
  },

  // Texto principal da marca.
  brand: {
    color: theme.colors.burgundy,
    fontSize: 32,
    fontWeight: theme.fontWeight.bold,
    letterSpacing: 3,
  },

  // Texto secundário da marca.
  bank: {
    color: theme.colors.wine,
    fontSize: theme.fontSize.medium,
    fontWeight: theme.fontWeight.medium,
    letterSpacing: 5,
  },

  // Área do título e da explicação.
  headerContainer: {
    marginBottom: theme.spacing.xl,
  },

  // Título principal da tela.
  title: {
    color: theme.colors.espresso,
    fontSize: theme.fontSize.title,
    fontWeight: theme.fontWeight.bold,
    marginBottom: theme.spacing.sm,
  },

  // Texto explicativo abaixo do título.
  subtitle: {
    color: theme.colors.espresso,
    fontSize: theme.fontSize.medium,
    lineHeight: 24,
  },

  // Área dos campos e do botão principal.
  formContainer: {
    width: "100%",
  },

  // Link "Não recebi o código", centralizado abaixo do botão.
  linkButton: {
    alignSelf: "center",
    marginTop: theme.spacing.md,
  },

  // Texto do link, na cor da marca e sublinhado para parecer clicável.
  linkText: {
    color: theme.colors.burgundy,
    fontSize: theme.fontSize.small,
    fontWeight: theme.fontWeight.medium,
    textDecorationLine: "underline",
  },

  // Espaço antes do botão de voltar.
  backContainer: {
    marginTop: theme.spacing.xl,
  },
});
