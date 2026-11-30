import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import theme from "../constants/theme";

const Input = ({
  label,
  value,
  onChangeText,
  onBlur,
  onEndEditing,
  placeholder,
  secureTextEntry = false,
  keyboardType = 'default',
  autoCapitalize = 'none',
  error = '',
  maxLength,
}) => {
  // Verifica se existe alguma mensagem de erro para o campo.
  const hasError = Boolean(error);

  // Campos de senha começam escondidos. O olhinho deixa a pessoa conferir
  // o que digitou antes de enviar, e esconder de novo com outro toque.
  const [showText, setShowText] = useState(false);
  const hideText = secureTextEntry && !showText;

  return (
    <View style={styles.container}>
      {/* Nome do campo */}
      <Text style={styles.label}>{label}</Text>

      {/* Campo onde o usuário digita a informação */}
      <View>
        <TextInput
          value={value}
          onChangeText={onChangeText}
          onBlur={onBlur}
          onEndEditing={onEndEditing}
          placeholder={placeholder}
          secureTextEntry={hideText}
          keyboardType={keyboardType}
          // Em senha, o teclado nunca deve colocar maiúscula nem corrigir palavras sozinho:
          // a senha precisa ficar exatamente como a pessoa digitou.
          autoCapitalize={secureTextEntry ? "none" : autoCapitalize}
          autoCorrect={secureTextEntry ? false : undefined}
          autoComplete={secureTextEntry ? "password" : undefined}
          maxLength={maxLength}
          style={[
            styles.input,
            secureTextEntry && styles.inputWithIcon,
            hasError && styles.inputError,
          ]}
        />

        {/* Olhinho: só aparece nos campos de senha */}
        {secureTextEntry && (
          <Pressable
            onPress={() => setShowText(!showText)}
            style={styles.eyeButton}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={showText ? "Esconder senha" : "Mostrar senha"}
          >
            <Ionicons
              name={showText ? "eye-off-outline" : "eye-outline"}
              size={22}
              color={theme.colors.espresso}
            />
          </Pressable>
        )}
      </View>

      {/* Mensagem de erro exibida abaixo do campo */}
      {hasError && <Text style={styles.errorText}>{error}</Text>}
    </View>
  );
};

const styles = StyleSheet.create({
  // Espaçamento geral do componente.
  container: {
    width: "100%",
    marginBottom: theme.spacing.md,
  },

  // Texto que identifica o campo.
  label: {
    color: theme.colors.espresso,
    fontSize: theme.fontSize.small,
    fontWeight: theme.fontWeight.medium,
    marginBottom: theme.spacing.sm,
  },

  // Aparência padrão do campo.
  input: {
    width: "100%",
    minHeight: 52,
    borderWidth: theme.borderWidth.thin,
    borderColor: theme.colors.roseDust,
    borderRadius: theme.radius.medium,
    backgroundColor: theme.colors.white,
    color: theme.colors.espresso,
    fontSize: theme.fontSize.medium,
    paddingHorizontal: theme.spacing.md,
  },

  // Deixa espaço à direita para o texto não passar por baixo do olhinho.
  inputWithIcon: {
    paddingRight: 48,
  },

  // Posição do olhinho: dentro do campo, encostado à direita e centralizado na altura.
  eyeButton: {
    position: "absolute",
    right: 0,
    top: 0,
    bottom: 0,
    width: 48,
    alignItems: "center",
    justifyContent: "center",
  },

  // Aparência do campo quando existe um erro.
  inputError: {
    borderColor: theme.colors.wine,
    borderWidth: theme.borderWidth.medium,
  },

  // Texto apresentado abaixo de um campo inválido.
  errorText: {
    color: theme.colors.wine,
    fontSize: theme.fontSize.small,
    marginTop: theme.spacing.xs,
  },
});

export default Input;
