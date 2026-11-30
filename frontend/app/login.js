
import { useRouter } from "expo-router";
import { useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { apiRequest, saveToken } from "../services/api";

import Button from "../components/Button";
import Input from "../components/Input";
import theme from "../constants/theme";
import { validateCNPJ } from "../utils/documentos";

// Mantém somente os números do identificador.
const onlyNumbers = (value) => value.replace(/\D/g, "");

// Valida o formato básico de e-mail.
const validateEmail = (value) => {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
};

// Valida o CPF e seus dígitos verificadores.
const validateCPF = (value) => {
  const cpf = onlyNumbers(value);

  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) {
    return false;
  }

  for (let position = 9; position <= 10; position++) {
    let sum = 0;

    for (let i = 0; i < position; i++) {
      sum += Number(cpf[i]) * (position + 1 - i);
    }

    const remainder = (sum * 10) % 11;
    const digit = remainder === 10 ? 0 : remainder;

    if (digit !== Number(cpf[position])) {
      return false;
    }
  }

  return true;
};

export default function Login() {
  // Permite navegar entre as telas.
  const router = useRouter();

  // Armazena os valores digitados.
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  // Segundo passo (conta com autenticação em duas etapas): o servidor devolve um "desafio"
  // que vale poucos minutos; junto com o código do app autenticador ele libera a sessão.
  const [challenge, setChallenge] = useState(null);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");

  // Envia o código de 6 números (ou um código de reserva XXXXX-XXXXX).
  const handleCode = async () => {
    if (!code.trim()) {
      setCodeError("Digite o código do app autenticador.");
      return;
    }
    try {
      setLoading(true);
      setCodeError("");
      const result = await apiRequest("/api/auth/login/2fa", {
        method: "POST",
        body: JSON.stringify({ challenge, code: code.trim() }),
      });
      await saveToken(result.token);
      setChallenge(null);
      setCode("");
      setPassword("");
      router.replace("/dashboard");
    } catch (error) {
      setCodeError(error.errors?.code || error.message);
    } finally {
      setLoading(false);
    }
  };

  // Voltar para senha: o desafio é descartado (o servidor deixa ele vencer sozinho).
  const cancelCode = () => {
    setChallenge(null);
    setCode("");
    setCodeError("");
  };

  // Valida os campos antes de continuar.
const handleLogin = async () => {
  const value = identifier.trim();

  if (!value) {
    Alert.alert("Atenção", "Informe seu e-mail, CPF ou CNPJ.");
    return;
  }

  // Conta pessoal entra com e-mail ou CPF; conta empresarial, com e-mail ou CNPJ.
  const isValidIdentifier =
    validateEmail(value) || validateCPF(value) || validateCNPJ(value);

  if (!isValidIdentifier) {
    Alert.alert(
      "Atenção",
      "Informe um e-mail, CPF ou CNPJ válido."
    );
    return;
  }

  if (!password) {
    Alert.alert("Atenção", "Informe sua senha.");
    return;
  }

  try {
    setLoading(true);

    const result = await apiRequest("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        identifier: value,
        password,
      }),
    });

    // Senha certa, mas a conta tem duas etapas: agora pede o código.
    if (result.twoFactorRequired) {
      setChallenge(result.challenge);
      setCode("");
      setCodeError("");
      return;
    }

    await saveToken(result.token);

    Alert.alert("Login", "Acesso realizado com sucesso!");

    router.replace("/dashboard");
  } catch (error) {
    Alert.alert("Não foi possível entrar", error.message);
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

      {/* Título e descrição */}
      <View style={styles.headerContainer}>
        <Text style={styles.title}>Acesse sua conta</Text>

        <Text style={styles.subtitle}>
          Entre para acessar os serviços do Parabon Bank.
        </Text>
      </View>

      {/* Segundo passo: código do app autenticador */}
      {challenge ? (
        <View style={styles.formContainer}>
          <Text style={styles.codeInfo}>
            Sua conta tem autenticação em duas etapas. Abra o app autenticador e digite o código de 6 números do Parabon Bank.
            Sem o celular? Use um dos seus códigos de reserva.
          </Text>
          <Input
            label="Código"
            value={code}
            onChangeText={setCode}
            placeholder="000000"
            keyboardType={/[A-Za-z-]/.test(code) ? "default" : "number-pad"}
            autoCapitalize="characters"
            maxLength={11}
            error={codeError}
          />
          <Button title="Confirmar" onPress={handleCode} loading={loading} disabled={loading} />
          <Pressable onPress={cancelCode} style={styles.backToPassword} hitSlop={8}>
            <Text style={styles.forgotText}>Voltar para a senha</Text>
          </Pressable>
        </View>
      ) : (
      <>
      {/* Formulário de login */}
      <View style={styles.formContainer}>
        <Input
          label="E-mail, CPF ou CNPJ"
          value={identifier}
          onChangeText={setIdentifier}
          placeholder="Digite seu e-mail, CPF ou CNPJ"
        />

        <Input
          label="Senha"
          value={password}
          onChangeText={setPassword}
          placeholder="Digite sua senha"
          secureTextEntry
        />

        {/* Atalho para quem não lembra a senha: abre a tela de recuperação */}
        <Pressable
          onPress={() => router.push("/esqueci-senha")}
          style={styles.forgotButton}
          hitSlop={8}
        >
          <Text style={styles.forgotText}>Esqueci minha senha</Text>
        </Pressable>

        <Button
  title="Entrar"
  onPress={handleLogin}
  loading={loading}
  disabled={loading}
/>
      </View>

      {/* Área para criação de uma nova conta */}
      <View style={styles.registerContainer}>
        <Text style={styles.registerText}>
          Ainda não possui uma conta?
        </Text>

        <Button
          title="Criar conta"
          variant="secondary"
          onPress={() => router.push("/cadastro")}
        />
      </View>
      </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  // Container principal da tela.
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

  // Área do título e subtítulo.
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

  // Área dos campos e botão.
  formContainer: {
    width: "100%",
  },

  // "Esqueci minha senha": discreto, alinhado à direita, logo abaixo do campo de senha.
  forgotButton: {
    alignSelf: "flex-end",
    marginTop: -theme.spacing.sm,
    marginBottom: theme.spacing.md,
  },

  // Texto do link, na cor da marca e sublinhado para parecer clicável.
  forgotText: {
    color: theme.colors.burgundy,
    fontSize: theme.fontSize.small,
    fontWeight: theme.fontWeight.medium,
    textDecorationLine: "underline",
  },

  // Explicação do segundo passo (código do app autenticador).
  codeInfo: {
    color: theme.colors.espresso,
    fontSize: theme.fontSize.small,
    lineHeight: 20,
    marginBottom: theme.spacing.md,
  },

  // "Voltar para a senha", centralizado abaixo do botão.
  backToPassword: {
    alignSelf: "center",
    marginTop: theme.spacing.md,
  },

  // Área inferior relacionada ao cadastro.
  registerContainer: {
    marginTop: theme.spacing.xl,
    alignItems: "center",
  },

  // Texto acima do botão de cadastro.
  registerText: {
    color: theme.colors.espresso,
    fontSize: theme.fontSize.small,
    marginBottom: theme.spacing.sm,
  },
});
