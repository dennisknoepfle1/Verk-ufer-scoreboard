import { useEffect, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { Button, colors, Notice, ui } from "@/components/ui";
import { searchTerms, sortSearchHits, type Appointment } from "@/lib/calendar";
import { searchAppointments, type Person } from "@/lib/calendar-data";
import { AppointmentRow } from "./AppointmentRow";

/** Suchfeld über dem Kalender (Dennis 21.12.: Katharina sucht nach Name, Auto, Nummer, egal was). */
export function SearchBox({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <View style={styles.box} {...ui("input")}>
      <Text style={styles.icon}>🔍</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder="Termin suchen: Kunde, Auto, #Nummer, Telefon …"
        placeholderTextColor={colors.muted}
        style={[styles.input, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        accessibilityLabel="Termin suchen"
      />
      {value ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Suche leeren"
          onPress={() => onChange("")}
          style={styles.clear}
        >
          <Text style={styles.clearText}>✕</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Treffer über alle Zeiten, kommende zuerst. */
export function SearchResults({
  query,
  people,
  names,
  onClear,
}: {
  query: string;
  people: Person[];
  names?: Record<string, string>;
  onClear: () => void;
}) {
  const terms = searchTerms(query);
  const key = terms.join(" ");
  const [hits, setHits] = useState<Appointment[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!key) return;
    let live = true;
    setFailed(false);
    const t = setTimeout(() => {
      searchAppointments(key.split(" "), people)
        .then((r) => live && setHits(r))
        .catch(() => live && setFailed(true));
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // people ändert sich nur beim Neuladen; Suche hängt am Text
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, people.length]);

  if (!key)
    return (
      <Text style={styles.hint}>Bitte mindestens 2 Zeichen eingeben.</Text>
    );
  if (failed)
    return (
      <Notice tone="danger">
        Suche hat nicht geklappt. Bitte nochmal versuchen.
      </Notice>
    );
  if (!hits) return <Text style={styles.hint}>Suche läuft …</Text>;

  const { upcoming, past } = sortSearchHits(hits);
  return (
    <View style={{ gap: 10 }}>
      <View style={styles.head}>
        <Text style={styles.title}>
          {hits.length === 0
            ? "Nichts gefunden"
            : hits.length === 1
              ? "1 Termin gefunden"
              : `${hits.length}${hits.length >= 60 ? "+" : ""} Termine gefunden`}
        </Text>
        <Button
          small
          variant="ghost"
          title="Zurück zum Kalender"
          onPress={onClear}
        />
      </View>
      {hits.length === 0 && (
        <Text style={styles.hint}>
          Tipp: Nur einen Teil eingeben, z. B. den Nachnamen, „Golf“ oder die
          Bestandsnummer.
        </Text>
      )}
      {upcoming.length > 0 && <Text style={styles.section}>Kommend</Text>}
      {upcoming.map((a) => (
        <AppointmentRow
          key={a.id}
          a={a}
          showDate
          sellerName={names?.[a.seller_id]}
        />
      ))}
      {past.length > 0 && <Text style={styles.section}>Vergangen</Text>}
      {past.map((a) => (
        <AppointmentRow
          key={a.id}
          a={a}
          showDate
          sellerName={names?.[a.seller_id]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
  },
  icon: { fontSize: 16 },
  input: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.fg,
    fontWeight: "600",
  },
  clear: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.bg,
  },
  clearText: { color: colors.muted, fontWeight: "900" },
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    flexWrap: "wrap",
  },
  title: { fontWeight: "900", fontSize: 17, color: colors.fg },
  section: {
    fontWeight: "900",
    fontSize: 13,
    color: colors.muted,
    textTransform: "uppercase",
    letterSpacing: 0.6,
    marginTop: 4,
  },
  hint: { color: colors.muted, fontWeight: "600" },
});
