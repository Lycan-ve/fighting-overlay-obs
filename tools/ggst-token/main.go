package main

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	steamworks "github.com/crocchetto/go-steamworks"
	"github.com/vmihailenco/msgpack/v5"
)

const (
	ggstAppID     = 1384160
	ggstIdentity  = "ggst-game.guiltygear.com"
	baseURL       = "https://ggst-game.guiltygear.com"
	pathLogin     = "/api/user/login"
	apiVersion    = "0.4.9"
	clientVersion = "1"
	userAgent     = "GGST/Steam"
	contentType   = "application/x-www-form-urlencoded"
	ticketTimeout = 10 * time.Second
)

// Clave AES-GCM del cliente de GGST (la misma que usa la libreria ggst-go).
var apiKey = []byte{
	0xEE, 0xBC, 0x1F, 0x57, 0x48, 0x7F, 0x51, 0x92,
	0x1C, 0x04, 0x65, 0x66, 0x5F, 0x8A, 0xE6, 0xD1,
	0x65, 0x8B, 0xB2, 0x6D, 0xE6, 0xF8, 0xA0, 0x69,
	0xA3, 0x52, 0x02, 0x93, 0xA5, 0x72, 0x07, 0x8F,
}

// ---------- cifrado ----------

func newGCM() (cipher.AEAD, error) {
	block, err := aes.NewCipher(apiKey)
	if err != nil {
		return nil, fmt.Errorf("crypto: clave AES invalida: %w", err)
	}
	return cipher.NewGCM(block)
}

func encrypt(plaintext []byte) (string, error) {
	gcm, err := newGCM()
	if err != nil {
		return "", err
	}
	nonce := make([]byte, 12)
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	sealed := gcm.Seal(nonce[:12:12], nonce, plaintext, nil)
	return base64.RawURLEncoding.EncodeToString(sealed), nil
}

func decrypt(raw []byte) ([]byte, error) {
	if len(raw) < 12 {
		return nil, fmt.Errorf("respuesta demasiado corta (%d bytes)", len(raw))
	}
	gcm, err := newGCM()
	if err != nil {
		return nil, err
	}
	return gcm.Open(nil, raw[:12], raw[12:], nil)
}

// ---------- peticion de login (misma forma que ggst-go) ----------

func encodeLogin(steamID, steamHex, ticket string) ([]byte, error) {
	header := []any{"", "", 10, apiVersion, 3}
	body := []any{1, steamID, steamHex, 256, ticket}
	return msgpack.Marshal([]any{header, body})
}

func sendLogin(ctx context.Context, payload []byte) ([]byte, error) {
	enc, err := encrypt(payload)
	if err != nil {
		return nil, err
	}
	form := url.Values{"data": {enc}}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, baseURL+pathLogin, strings.NewReader(form.Encode()))
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Content-Type", contentType)
	req.Header.Set("Cache-Control", "no-store")
	req.Header.Set("x-client-version", clientVersion)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("el servidor respondio HTTP %d: %q", resp.StatusCode, snippet(raw, 200))
	}
	return raw, nil
}

func snippet(b []byte, n int) string {
	if len(b) > n {
		b = b[:n]
	}
	return string(b)
}

// ---------- decodificacion tolerante ----------

func toString(v any) (string, bool) {
	switch t := v.(type) {
	case string:
		return t, true
	case []byte:
		return string(t), true
	}
	return "", false
}

func toInt(v any) (int64, bool) {
	switch t := v.(type) {
	case int8:
		return int64(t), true
	case int16:
		return int64(t), true
	case int32:
		return int64(t), true
	case int64:
		return t, true
	case int:
		return int64(t), true
	case uint8:
		return int64(t), true
	case uint16:
		return int64(t), true
	case uint32:
		return int64(t), true
	case uint64:
		return int64(t), true
	case float32:
		return int64(t), true
	case float64:
		return int64(t), true
	}
	return 0, false
}

// dump imprime cualquier valor msgpack de forma legible, anotando tipos.
func dump(b *strings.Builder, v any, indent string) {
	switch t := v.(type) {
	case []any:
		if len(t) == 0 {
			b.WriteString("[]")
			return
		}
		b.WriteString("[\n")
		for _, e := range t {
			b.WriteString(indent + "  ")
			dump(b, e, indent+"  ")
			b.WriteString(",\n")
		}
		b.WriteString(indent + "]")
	case map[string]any:
		if len(t) == 0 {
			b.WriteString("{}")
			return
		}
		b.WriteString("{\n")
		for k, e := range t {
			b.WriteString(indent + "  " + strconv.Quote(k) + ": ")
			dump(b, e, indent+"  ")
			b.WriteString(",\n")
		}
		b.WriteString(indent + "}")
	case map[any]any:
		if len(t) == 0 {
			b.WriteString("{}")
			return
		}
		b.WriteString("{\n")
		for k, e := range t {
			b.WriteString(indent + "  " + fmt.Sprintf("%v", k) + ": ")
			dump(b, e, indent+"  ")
			b.WriteString(",\n")
		}
		b.WriteString(indent + "}")
	case nil:
		b.WriteString("null")
	case string:
		b.WriteString(strconv.Quote(t))
	case []byte:
		b.WriteString("bin[" + strconv.Itoa(len(t)) + "]: " + hex.EncodeToString(t))
	default:
		fmt.Fprintf(b, "%v (%T)", t, t)
	}
}

type loginInfo struct {
	Token    string
	PlayerID string
	Name     string
	SteamID  string
}

// extractLogin prueba la forma conocida:
// [ [token, int, fecha, v1, v2, v3, s1, s2], [int, [playerID, name, steamID, steamHex, plataforma]] ]
func extractLogin(top []any) (loginInfo, bool) {
	var info loginInfo
	if len(top) < 2 {
		return info, false
	}
	header, ok := top[0].([]any)
	if !ok || len(header) < 1 {
		return info, false
	}
	token, ok := toString(header[0])
	if !ok || token == "" {
		return info, false
	}
	info.Token = token
	if body, ok := top[1].([]any); ok && len(body) >= 2 {
		if inner, ok := body[1].([]any); ok {
			if len(inner) > 0 {
				info.PlayerID, _ = toString(inner[0])
			}
			if len(inner) > 1 {
				info.Name, _ = toString(inner[1])
			}
			if len(inner) > 2 {
				info.SteamID, _ = toString(inner[2])
			}
		}
	}
	return info, true
}

var hexTokenRe = regexp.MustCompile(`^[0-9a-fA-F]{16,}$`)
var digitsRe = regexp.MustCompile(`^[0-9]{5,}$`)

func walk(v any, path string, fn func(path string, v any)) {
	switch t := v.(type) {
	case []any:
		for i, e := range t {
			walk(e, fmt.Sprintf("%s[%d]", path, i), fn)
		}
	case map[string]any:
		for k, e := range t {
			walk(e, path+"."+k, fn)
		}
	case map[any]any:
		for k, e := range t {
			walk(e, fmt.Sprintf("%s.%v", path, k), fn)
		}
	default:
		fn(path, v)
	}
}

// scanCredentials busca candidatos a token (hex largo) y Player ID (digitos)
// en cualquier parte de la respuesta, por si el servidor movio los campos.
func scanCredentials(top any, steamID string) (tokens, players [][2]string) {
	walk(top, "$", func(path string, v any) {
		s, ok := toString(v)
		if !ok || s == "" || s == steamID {
			return
		}
		switch {
		case hexTokenRe.MatchString(s) && len(tokens) < 3:
			tokens = append(tokens, [2]string{path, s})
		case digitsRe.MatchString(s) && len(players) < 3:
			players = append(players, [2]string{path, s})
		}
	})
	return
}

func printResult(info loginInfo) {
	fmt.Println()
	fmt.Println("==================================================")
	fmt.Println("Copia estos dos valores en el panel del overlay:")
	fmt.Println()
	fmt.Println("Token de sesion:")
	fmt.Println(info.Token)
	fmt.Println()
	fmt.Println("Player ID:")
	fmt.Println(info.PlayerID)
	if info.Name != "" {
		fmt.Println()
		fmt.Println("(jugador: " + info.Name + ")")
	}
	fmt.Println("==================================================")
	fmt.Println("El token caduca cuando lo caduca el servidor del juego:")
	fmt.Println("si el panel avisa, vuelve a ejecutar este helper.")
}

func main() {
	// Steam
	if err := os.Setenv("SteamAppId", strconv.Itoa(ggstAppID)); err != nil {
		log.Fatal(err)
	}
	if err := steamworks.Init(); err != nil {
		log.Fatal("No se pudo inicializar Steam. Comprueba que Steam esta abierto y que steam_api64.dll en esta carpeta es la del SDK de Steamworks: ", err)
	}
	steamID := uint64(steamworks.SteamUser().GetSteamID())
	if steamID == 0 {
		log.Fatal("No hay sesion de Steam: abre Steam e inicia sesion.")
	}
	ticket, err := steamworks.GetAuthTicketForWebApiBlocking(ggstIdentity, ticketTimeout)
	if err != nil {
		log.Fatal("No se pudo pedir el ticket a Steam: ", err)
	}
	steamIDStr := strconv.FormatUint(steamID, 10)

	payload, err := encodeLogin(steamIDStr, strconv.FormatUint(steamID, 16), ticket)
	if err != nil {
		log.Fatal("No se pudo codificar la peticion: ", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	raw, err := sendLogin(ctx, payload)
	if err != nil {
		log.Fatal("Login: ", err)
	}
	plaintext, err := decrypt(raw)
	if err != nil {
		log.Fatalf("No se pudo descifrar la respuesta: %v\nCuerpo hex: %s", err, hex.EncodeToString(raw))
	}

	var top any
	if err := msgpack.Unmarshal(plaintext, &top); err != nil {
		log.Fatalf("La respuesta no es msgpack valido: %v\nTexto plano (%d bytes): %q", err, len(plaintext), snippet(plaintext, 400))
	}

	if topArr, ok := top.([]any); ok {
		if info, ok := extractLogin(topArr); ok && info.PlayerID != "" {
			printResult(info)
			return
		}
		// Cuerpo reducido a un codigo: el servidor rechazo el login.
		if body, ok := topArr[1].([]any); ok && len(body) == 1 {
			if code, ok := toInt(body[0]); ok {
				fmt.Printf("El servidor rechazo el login con el codigo %d (sin datos de jugador).\n", code)
				fmt.Println("El header trae token, pero sin Player ID el panel no puede usarlo.")
				fmt.Println("Este helper ya envia API 0.4.9. Si el codigo persiste:")
				fmt.Println("  - comprueba que Steam este en linea (no modo sin conexion),")
				fmt.Println("  - abre GGST una vez hasta la pantalla de titulo por si hay actualizacion,")
				fmt.Println("  - reintenta: a veces el backend de Steam tarda en validar el ticket.")
				os.Exit(1)
			}
		}
		// Distinguir rechazo del ticket frente a cambio de formato.
		if header, ok := topArr[0].([]any); ok && len(header) > 0 {
			if t, ok := toString(header[0]); ok && t == "" {
				fmt.Println("El servidor devolvio un token VACIO: rechazo el ticket de Steam.")
				fmt.Println("Prueba: abre Steam en linea, abre GGST una vez hasta la pantalla de titulo,")
				fmt.Println("y vuelve a ejecutar este helper. Si persiste, la API puede haber cambiado.")
				os.Exit(1)
			}
		}
	}

	fmt.Println("La respuesta del servidor no tiene la forma esperada.")
	fmt.Println("Contenido decodificado:")
	var b strings.Builder
	dump(&b, top, "")
	fmt.Println(b.String())
	fmt.Println()
	fmt.Println("Hex:", hex.EncodeToString(plaintext))

	tokens, players := scanCredentials(top, steamIDStr)
	if len(tokens) > 0 || len(players) > 0 {
		fmt.Println()
		fmt.Println("Candidatos encontrados buscando patrones:")
		for _, t := range tokens {
			fmt.Printf("  posible token     en %s: %s\n", t[0], t[1])
		}
		for _, p := range players {
			fmt.Printf("  posible Player ID en %s: %s\n", p[0], p[1])
		}
	}
	fmt.Println()
	fmt.Println("Si nada de esto sirve, copia TODO el bloque de arriba y lo revisamos.")
	os.Exit(1)
}
