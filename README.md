# Partykanalen 📺🎮

En «spillkanal» med partyspill for 2 spillere. Spillene vises på TV-en, og mobiltelefonene brukes som kontrollere.
Man velger spill fra mobilen, så du trenger ikke fjernkontrollen.

**Spillene:**

| Spill | Kort fortalt | Knapp |
| --- | --- | --- |
| 🟡 **Sumo Arena** | Dytt motstanderen ut av den runde plattformen. Plattformen krymper etter 15 sekunder. Først til 3. | DYTT |
| 🧊 **Airhockey** | Skyt pucken i motstanderens mål. Du styrer køllen på din egen halvdel. Først til 5 mål. | SKUDD |
| ⚡ **Lysløype** | Du kjører en lysende strek som etterlater et spor. Den som krasjer i en vegg eller et spor, er ute. Først til 3. | TURBO |

## Kom i gang

Du trenger [Node.js](https://nodejs.org) (versjon 18 eller nyere).

**Enklest (Windows):** Dobbeltklikk på `start.bat` i prosjektmappen. Den installerer pakkene første gang,
starter serveren og åpner TV-siden i nettleseren. Kjører serveren allerede, åpnes bare TV-siden.
La vinduet stå åpent mens dere spiller, og lukk det for å stoppe serveren.
(Vil du ikke at TV-siden skal åpnes på PC-en, endrer du `OPEN_BROWSER=1` til `0` øverst i filen.)

**Eller fra en terminal:**

```bash
npm install
```

```bash
npm start
```

Terminalen skriver da noe sånt som:

```
   Åpne denne adressen i nettleseren på TV-en:

     http://192.168.0.144:3000/tv
```

## Få det opp på TV-en

PC-en kjører serveren. TV-en viser bare en nettside. Velg én av disse:

- **HDMI-kabel fra PC-en til TV-en** (enklest og mest stabilt): Åpne `http://localhost:3000/tv` på PC-en og trykk **Fullskjerm**.
- **Nettleseren på smart-TV-en:** Skriv inn adressen fra terminalen. Det fungerer, men TV-nettlesere kan være trege.
- **Chromecast / Google TV:** Åpne `http://localhost:3000/tv` i Chrome og velg ⋮ → *Cast*.

Klikk én gang på TV-siden (eller trykk en tast) for å slå på lyden. Tasten `F` gir fullskjerm.

## Slik spiller dere

1. **Startskjermen:** Skann QR-koden på TV-en med mobilkameraet. Du kan også skrive inn adressen og romkoden under QR-koden.
2. **Skriv navnet ditt** på mobilen. Navnet huskes til neste gang. Spiller 1 er **rød** og Spiller 2 er **blå**, og hele kontrolleren har din farge.
3. **Lederen** 👑 er den første som kobler til. Lederen trykker **START** når alle er med.
4. **Spillmenyen:** Lederen velger spill på mobilen (trykk på et spill og så **SPILL ▶**). TV-en viser hva lederen velger.
   Spill som krever flere spillere enn det er med, er gråe.
5. **«Slik spiller du»:** TV-en forklarer reglene. Snu telefonen til liggende modus, og alle trykker **KLAR**.
6. **Spillet:** Venstre halvdel av mobilen er en joystick (sett tommelen ned hvor som helst og dra). Høyre halvdel er handlingsknappen.
   Knappen fylles opp igjen mens den lades.
7. **Etter kampen:** Alle trykker **SPILL IGJEN** for en ny kamp, eller lederen trykker **← Velg et annet spill**.
   Under en kamp kan lederen trykke **☰ Meny** oppe til høyre (to ganger) for å avslutte og gå tilbake til menyen.

**Tips (iPhone):** Trykk Del → «Legg til på Hjem-skjerm». Da åpnes kontrolleren i fullskjerm uten adresselinje,
og den husker romkoden.

### Hvis mobilen mister kontakten

Går mobilen i dvale eller mister nett midt i en kamp, pauses spillet, og TV-en viser «Venter på Ola …».
Åpne kontrolleren igjen (i samme nettleser), så får du tilbake plassen og navnet ditt, og spillet fortsetter etter en kort nedtelling.
Mister lederen kontakten, blir den andre spilleren leder.
Utenfor en kamp frigjøres plassen hvis en spiller er borte i mer enn 30 sekunder.

Lastes TV-siden inn på nytt, får den samme rom og de samme spillerne tilbake, men starter på startskjermen igjen.

## Mobilen får ikke kontakt?

- **Samme wifi:** Mobilen og PC-en må være på *samme* wifi-nettverk. Mobildata (4G/5G) fungerer ikke.
  Noen rutere har et eget «gjestenett» som ikke kan snakke med andre enheter. Bruk vanlig nett.
- **Brannmur på PC-en (Windows):** Første gang du kjører `npm start`, spør Windows om Node.js skal få tilgang til nettverket.
  Huk av for **Private nettverk** og trykk *Tillat*. Har du trykket «Avbryt» tidligere:
  Søk etter «Tillat en app gjennom Windows-brannmuren» → finn *Node.js JavaScript Runtime* → huk av for *Privat*.
  Sjekk også at wifi-nettverket ditt er satt som **Privat** nettverk (Innstillinger → Nettverk og Internett → Wi-Fi → nettverket ditt).
- **Mac:** Systeminnstillinger → Nettverk → Brannmur. Tillat innkommende tilkoblinger for `node`.
- **Feil IP-adresse:** Har PC-en flere nettverkskort (VPN, WSL, Docker, VirtualBox …), kan den ha valgt feil adresse.
  Terminalen viser da flere alternativer under «Prøv en av disse». Du kan også velge adressen selv:
  ```bash
  HOST_IP=192.168.0.144 npm start
  ```
  (I Windows PowerShell: `$env:HOST_IP="192.168.0.144"; npm start`)
- **Test fra mobilen:** Åpne `http://<ip-adressen>:3000/tv` i mobilens nettleser. Kommer ikke siden opp,
  er det nettverket eller brannmuren som stopper det, ikke spillet.
- **«Rommet er fullt»:** Det er allerede to spillere i rommet. Last inn TV-siden på nytt for å lage et nytt rom.

## Teste uten mobil

Kontrolleren kan brukes på PC med tastaturet:

| Tast | Handling |
| --- | --- |
| `W` `A` `S` `D` eller piltastene | Styre (i menyen: opp/ned) |
| `Mellomrom` / `Enter` | Handlingsknappen, START, SPILL eller KLAR |
| `Backspace` / `Esc` | Lederen går tilbake |

To faner i *samme* nettleser deler spiller-ID og navn. Legg derfor til `&p=1` og `&p=2` i adressen for å få to ulike spillere:

```
http://localhost:3000/c?room=ABCD&p=1
http://localhost:3000/c?room=ABCD&p=2
```

(Bytt `ABCD` med romkoden på TV-en.) Merk at nettleseren pauser spillet når TV-fanen ikke er synlig,
så bruk gjerne to vinduer ved siden av hverandre.

TV-siden kan også styres med tastaturet (nyttig med PC koblet til TV-en): piltaster i menyen, `Enter` = velg, `Backspace` = tilbake.

## Automatiske tester

```bash
npm test
```

| Test | Hva den sjekker |
| --- | --- |
| `test/simulate-controllers.js` | Starter serveren og simulerer en TV og flere mobiler: rom, navn, fullt rom, input, status, gjenoppkobling og omstart av TV-en |
| `test/portal-logic.js` | Kanalen: leder, navn, meny, intro, KLAR, pause/fortsett, avslutt, «Spill igjen» og ny leder |
| `test/sumo-logic.js` | Sumo Arena: fart, dytt, kollisjon, fall, uavgjort, krymping og «først til 3» |
| `test/airhockey-logic.js` | Airhockey: halvdeler, treff, mål, vant, anti-stopp og simulerte kamper mellom to boter |
| `test/lysloype-logic.js` | Lysløype: fart, svinger, U-sving, krasj i spor og vegg, turbo og «først til 3» |

## Hvordan det henger sammen

```
server.js                     Generisk: rom, romkoder, navn, tilkobling og videresending. Kjenner IKKE spillene.
public/
  shared/players.js           Spillerfarger (felles for TV og mobil)
  tv/
    portal.js                 "Hjernen" i kanalen: start → meny → intro → spill → etter kampen, leder, pause
    tv.js                     Kobler portalen til nettverket og til skjermen (HTML + canvas)
    audio.js                  Lydeffekter med Web Audio API (ingen lydfiler)
  controller/                 Mobilkontrolleren: navn, meny, joystick + knapp, Safari-tilpasninger, wake lock
  games/
    shared/gamekit.js         Felles for alle spill: figuren med øyne, poengtavle, nedtelling, vinnerskjerm, lyder
    sumo/sumo.js              Sumo Arena
    airhockey/airhockey.js    Airhockey
    lysloype/lysloype.js      Lysløype
test/                         Automatiske tester
scripts/make-icons.js         Lager app-ikonene (PNG) på nytt
```

**TV-en er sjefen** (host-authoritative): All logikk og fysikk kjører i TV-nettleseren. Serveren sender bare beskjeder videre:

```
Mobil  --ctrl:input / ctrl:button-->  Server  --input-->      TV  (portalen og spillet bestemmer)
Mobil  <--------- state -------------  Server  <--tv:state--  TV  (hvilken visning, tekst, nedkjøling, poeng)
```

Mobilen er «dum»: Den viser bare det TV-en sier (`view`: `name`, `lobby`, `menu`, `ready` eller `play`).
Derfor trenger verken serveren eller kontrolleren endringer når du lager et nytt spill.

### Lage et nytt spill

1. Lag `public/games/mittspill/mittspill.js`:

```js
(function (root) {
  const K = root.GameKit; // felles verktøy (drawBall, drawScoreboard, createCountdown, sounds …)

  root.TVGames = root.TVGames || {};
  root.TVGames.mittspill = {
    id: 'mittspill',
    title: 'Mitt spill',
    tagline: 'Kort beskrivelse til menyen',
    minPlayers: 2,
    maxPlayers: 2,
    accent: '#ff8ad8',                      // farge på kortet i menyen
    howTo: ['🕹️ Joystick: …', '💥 KNAPP: …'],  // vises på «Slik spiller du»
    thumbnail(ctx, w, h, players) { /* tegn et miniatyrbilde til menyen */ },
    create(host) {
      // host.players[slot] = { name, color, light, dark }   host.slots = [0, 1]
      // host.setControllerState(slot, { actionLabel, status, canAct, cooldown, score })
      // host.matchOver(vinnerSlot)  når kampen er ferdig
      return {
        startMatch() {},          // ny kamp (kalles også ved «Spill igjen»)
        update(dt) {},            // 60 ganger i sekundet
        render(ctx, info) {},     // tegn på 1920x1080
        onInput(slot, msg) {},    // { type: 'move', x, y } eller { type: 'button', id: 'action', down }
      };
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
```

2. Legg til `<script src="/games/mittspill/mittspill.js"></script>` i `public/tv/index.html` (rekkefølgen er rekkefølgen i menyen).

Det er alt. Spillet dukker opp i menyen.

### Justere spillfølelsen

Alle tallene ligger øverst i hvert spill (`CFG`): fart, friksjon, dyttkraft, nedkjøling, størrelser og hvor mange seire som trengs.
Vil du ha flere enn 2 spillere senere, endrer du `MAX_PLAYERS` i `public/tv/tv.js` (serveren, portalen og fargene støtter opptil 4).
Spillene er i dag laget for 2. Lysløype har startplasser til 4, men poengtavla må tilpasses før `maxPlayers` kan økes.
