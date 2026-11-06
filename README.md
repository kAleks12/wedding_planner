# Budżet wesela

Statyczne narzędzie do planowania budżetu wesela. Działa w przeglądarce, bez serwera, bez kont i bez zewnętrznych bibliotek JS. Pliki Excel generuje i czyta własny moduł `js/xlsx-lite.js`.

## Funkcje

- **Warianty budżetu**: tworzenie, duplikowanie, zmiana nazwy i porównanie wariantów obok siebie (np. „100 gości + Dworek” i „140 gości + Hotel”).
- **Goście**: dorośli, dzieci (płatne jako % talerzyka) i obsługa jedząca na sali (DJ, fotograf…).
- **Kontrahenci**: dowolna liczba, 6 sposobów rozliczenia: stała kwota, za talerzyk, za gościa, za dorosłego, za godzinę, za sztukę. Kilka ofert w jednej kategorii: do budżetu wlicza się tylko zaznaczona, a najtańsza dostaje oznaczenie.
- **Budżet**: budżet całkowity, rezerwa %, opcjonalne limity kategorii (z automatycznym rozdziałem wg typowych proporcji) i pasek wykorzystania.
- **Wpływ liczby gości**: koszt każdego dodatkowego gościa, maksymalna liczba gości mieszcząca się w budżecie i symulacja ±30 osób.
- **Płatności**: kwota zapłacona i termin u każdego kontrahenta; widać zaległe płatności i te przypadające w ciągu 30 dni.
- **Koperty**: szacunek prezentów od gości, żeby zobaczyć koszt netto.
- **Eksport do Excel**: arkusze z działającymi formułami (Podsumowanie, Ustawienia, Kontrahenci, Budżety kategorii). Po zmianie liczby gości w Excelu koszty przeliczają się same. Arkusz Kontrahenci ma 40 pustych wierszy z formułami do dopisywania pozycji.
- **Import z Excel**: przywraca wariant z pliku, także po edycji w Excelu, LibreOffice lub Google Sheets (pobranym jako .xlsx). Plik można też przeciągnąć na stronę.
- Dane zapisują się automatycznie w `localStorage` przeglądarki. Jest tryb ciemny, widok mobilny i wydruk (Ctrl+P).

## Wdrożenie na GitHub Pages

1. Utwórz repozytorium i wrzuć do niego zawartość tego folderu (`index.html` w katalogu głównym).
2. **Settings → Pages → Build and deployment → Source: Deploy from a branch**, wybierz `main` / `(root)`.
3. Po ok. minucie strona będzie pod `https://<login>.github.io/<repo>/`.

```bash
git init && git add . && git commit -m "Budżet wesela"
git branch -M main
git remote add origin git@github.com:<login>/<repo>.git
git push -u origin main
```

Lokalnie: `python3 -m http.server` w tym folderze i otwórz http://localhost:8000.

## Uwagi

- Dane są w przeglądarce, na jednym urządzeniu. Do przeniesienia lub kopii zapasowej używaj eksportu do Excel.
- Przy imporcie liczy się kolumna **Cena jednostkowa** i **Rozliczenie**; kolumna „Koszt” jest wyliczana ponownie przez aplikację.
- Wartości w kolumnie „Rozliczenie” muszą być jedną z: `Stała kwota`, `Za talerzyk`, `Za gościa`, `Za dorosłego`, `Za godzinę`, `Za sztukę`.
- Import wymaga nowoczesnej przeglądarki (Chrome/Edge 103+, Firefox 113+, Safari 16.4+).

## Struktura

```
index.html          – układ strony
css/style.css       – wygląd (jasny/ciemny, mobile, druk)
js/xlsx-lite.js     – zapis/odczyt .xlsx bez zależności
js/app.js           – logika, obliczenia, eksport/import
.nojekyll           – wyłącza przetwarzanie Jekyll na GitHub Pages
```
