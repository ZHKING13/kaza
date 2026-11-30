import { Dimensions, Platform, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/** Barre de navigation Android la plus haute qu'on accepte de deviner (3 boutons : 48 dp) */
const MAX_GUESS = 56;
/** Au-delà, la fenêtre est réduite (écran partagé, fenêtre flottante) : ce n'est pas la barre de navigation */
const MAX_DIFFERENCE = 100;

/**
 * Marge à laisser en bas de l'écran pour ne pas passer sous la barre de navigation du système.
 *
 * Android affiche l'application sous la barre de navigation (bord à bord). Certains téléphones à 3 boutons
 * (touches en bas de l'écran) annoncent pourtant une marge nulle : la barre d'onglets et les boutons du bas se
 * retrouvent sous les touches. Dans ce cas, la hauteur de l'écran moins celle de la fenêtre donne la barre.
 */
export function useBottomInset(): number {
  const insets = useSafeAreaInsets();
  const { height: window } = useWindowDimensions();
  if (Platform.OS !== "android" || insets.bottom > 0) return insets.bottom;
  const guess = Dimensions.get("screen").height - window;
  return guess > 0 && guess <= MAX_DIFFERENCE ? Math.min(Math.round(guess), MAX_GUESS) : 0;
}
