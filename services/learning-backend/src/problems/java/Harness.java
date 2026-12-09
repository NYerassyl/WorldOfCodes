import java.io.InputStream;
import java.lang.reflect.Array;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Generic judge harness for user code in Solution.java. Reads a JSON payload
 * {fn, args, execution_ms} from stdin, finds the named method on Solution by
 * reflection, coerces the JSON arguments to that method's parameter types, calls
 * it under an execution-time watchdog, and prints {"ok":true,"value":...} (or
 * {"ok":false} / {"ok":false,"timedOut":true}) to stdout. No external libraries:
 * the Docker container is the sandbox and this image carries only the JDK.
 */
public final class Harness {
  public static void main(String[] ignored) {
    try {
      Object payload = new Json(readStdin()).parse();
      Map<?, ?> obj = (Map<?, ?>) payload;
      String fn = (String) obj.get("fn");
      List<?> args = (List<?>) obj.get("args");
      Object execRaw = obj.get("execution_ms");
      long executionMs = execRaw instanceof Number ? ((Number) execRaw).longValue() : 0L;
      if (fn == null || args == null || !fn.matches("[a-zA-Z_$][a-zA-Z0-9_$]*")) { System.out.print("{\"ok\":false}"); return; }

      Class<?> solution = Class.forName("Solution");
      Method method = findMethod(solution, fn, args.size());
      if (method == null) { System.out.print("{\"ok\":false}"); return; }
      method.setAccessible(true);
      Object instance = Modifier.isStatic(method.getModifiers()) ? null
        : solution.getDeclaredConstructor().newInstance();

      Class<?>[] types = method.getParameterTypes();
      Object[] call = new Object[types.length];
      for (int i = 0; i < types.length; i++) call[i] = coerce(args.get(i), types[i]);

      Object[] out = new Object[1];
      Throwable[] err = new Throwable[1];
      long[] elapsedMs = new long[] { -1L };
      Thread worker = new Thread(() -> {
        try {
          long startedAt = System.nanoTime();
          out[0] = method.invoke(instance, call);
          elapsedMs[0] = (System.nanoTime() - startedAt) / 1_000_000L;
        }
        catch (Throwable t) { err[0] = t; }
      });
      worker.setDaemon(true);
      worker.start();
      worker.join(executionMs > 0 ? executionMs : 0);
      if (worker.isAlive()) { System.out.print("{\"ok\":false,\"timedOut\":true}"); System.exit(0); }
      if (err[0] != null) { System.out.print("{\"ok\":false}"); return; }

      long peak = peakBytes();
      System.out.print("{\"ok\":true,\"ms\":" + elapsedMs[0] + ",\"memory\":" +
        (peak >= 0 ? Long.toString(peak) : "null") + ",\"value\":" + Json.write(out[0]) + "}");
    } catch (Throwable t) {
      System.out.print("{\"ok\":false}");
    }
  }

  /** Peak resident set of this process; -1 when /proc is unavailable. */
  private static long peakBytes() {
    try {
      for (String line : java.nio.file.Files.readAllLines(java.nio.file.Paths.get("/proc/self/status"))) {
        if (line.startsWith("VmHWM:")) return Long.parseLong(line.trim().split("\\s+")[1]) * 1024L;
      }
    } catch (Throwable ignored) {
    }
    return -1L;
  }

  private static Method findMethod(Class<?> type, String name, int arity) {
    Method match = null;
    for (Method m : type.getDeclaredMethods()) {
      if (!m.getName().equals(name) || m.isSynthetic() || m.isBridge()) continue;
      if (m.getParameterCount() != arity) continue;
      if (match != null) return null; // ambiguous overloads are unsupported
      match = m;
    }
    return match;
  }

  /** Convert a parsed JSON value into the target Java parameter type. */
  static Object coerce(Object value, Class<?> type) {
    if (type == int.class || type == Integer.class) return ((Number) value).intValue();
    if (type == long.class || type == Long.class) return ((Number) value).longValue();
    if (type == double.class || type == Double.class) return ((Number) value).doubleValue();
    if (type == float.class || type == Float.class) return ((Number) value).floatValue();
    if (type == short.class || type == Short.class) return ((Number) value).shortValue();
    if (type == boolean.class || type == Boolean.class) return (Boolean) value;
    if (type == String.class) return (String) value;
    if (type == char.class || type == Character.class) return ((String) value).charAt(0);
    if (type.isArray()) {
      List<?> list = (List<?>) value;
      Class<?> comp = type.getComponentType();
      Object array = Array.newInstance(comp, list.size());
      for (int i = 0; i < list.size(); i++) Array.set(array, i, coerce(list.get(i), comp));
      return array;
    }
    if (List.class.isAssignableFrom(type)) return value; // List<Object> passthrough
    throw new IllegalArgumentException("Unsupported parameter type: " + type);
  }

  private static String readStdin() throws Exception {
    InputStream in = System.in;
    StringBuilder sb = new StringBuilder();
    byte[] buf = new byte[4096];
    int n;
    while ((n = in.read(buf)) != -1) sb.append(new String(buf, 0, n, "UTF-8"));
    return sb.toString();
  }

  /** Minimal JSON: parse to Object trees and serialize Java values back to JSON. */
  static final class Json {
    private final String s;
    private int i;
    Json(String text) { this.s = text; }

    Object parse() {
      Object v = value();
      ws();
      return v;
    }

    private Object value() {
      ws();
      char c = s.charAt(i);
      if (c == '{') return object();
      if (c == '[') return array();
      if (c == '"') return string();
      if (c == 't') { expect("true"); return Boolean.TRUE; }
      if (c == 'f') { expect("false"); return Boolean.FALSE; }
      if (c == 'n') { expect("null"); return null; }
      return number();
    }

    private Map<String, Object> object() {
      Map<String, Object> m = new LinkedHashMap<>();
      i++; ws();
      if (s.charAt(i) == '}') { i++; return m; }
      while (true) {
        ws(); String key = string(); ws();
        if (s.charAt(i++) != ':') throw new RuntimeException("bad object");
        m.put(key, value()); ws();
        char c = s.charAt(i++);
        if (c == '}') return m;
        if (c != ',') throw new RuntimeException("bad object");
      }
    }

    private List<Object> array() {
      List<Object> list = new ArrayList<>();
      i++; ws();
      if (s.charAt(i) == ']') { i++; return list; }
      while (true) {
        list.add(value()); ws();
        char c = s.charAt(i++);
        if (c == ']') return list;
        if (c != ',') throw new RuntimeException("bad array");
      }
    }

    private String string() {
      if (s.charAt(i++) != '"') throw new RuntimeException("bad string");
      StringBuilder sb = new StringBuilder();
      while (true) {
        char c = s.charAt(i++);
        if (c == '"') return sb.toString();
        if (c == '\\') {
          char e = s.charAt(i++);
          switch (e) {
            case '"': sb.append('"'); break;
            case '\\': sb.append('\\'); break;
            case '/': sb.append('/'); break;
            case 'n': sb.append('\n'); break;
            case 't': sb.append('\t'); break;
            case 'r': sb.append('\r'); break;
            case 'b': sb.append('\b'); break;
            case 'f': sb.append('\f'); break;
            case 'u': sb.append((char) Integer.parseInt(s.substring(i, i + 4), 16)); i += 4; break;
            default: throw new RuntimeException("bad escape");
          }
        } else sb.append(c);
      }
    }

    private Object number() {
      int start = i;
      boolean real = false;
      while (i < s.length()) {
        char c = s.charAt(i);
        if (c == '-' || c == '+' || (c >= '0' && c <= '9')) { i++; continue; }
        if (c == '.' || c == 'e' || c == 'E') { real = true; i++; continue; }
        break;
      }
      String num = s.substring(start, i);
      return real ? (Object) Double.valueOf(num) : (Object) Long.valueOf(num);
    }

    private void expect(String word) {
      if (!s.startsWith(word, i)) throw new RuntimeException("bad literal");
      i += word.length();
    }

    private void ws() { while (i < s.length() && Character.isWhitespace(s.charAt(i))) i++; }

    static String write(Object v) {
      StringBuilder sb = new StringBuilder();
      writeInto(v, sb);
      return sb.toString();
    }

    private static void writeInto(Object v, StringBuilder sb) {
      if (v == null) { sb.append("null"); return; }
      if (v instanceof String) { writeString((String) v, sb); return; }
      if (v instanceof Boolean) { sb.append(((Boolean) v) ? "true" : "false"); return; }
      if (v instanceof Double || v instanceof Float) {
        double d = ((Number) v).doubleValue();
        if (d == Math.rint(d) && !Double.isInfinite(d)) sb.append(Long.toString((long) d));
        else sb.append(Double.toString(d));
        return;
      }
      if (v instanceof Number) { sb.append(v.toString()); return; }
      if (v instanceof Character) { writeString(v.toString(), sb); return; }
      if (v.getClass().isArray()) {
        sb.append('[');
        int len = Array.getLength(v);
        for (int k = 0; k < len; k++) { if (k > 0) sb.append(','); writeInto(Array.get(v, k), sb); }
        sb.append(']');
        return;
      }
      if (v instanceof List) {
        sb.append('[');
        List<?> list = (List<?>) v;
        for (int k = 0; k < list.size(); k++) { if (k > 0) sb.append(','); writeInto(list.get(k), sb); }
        sb.append(']');
        return;
      }
      if (v instanceof Map) {
        sb.append('{');
        boolean first = true;
        for (Map.Entry<?, ?> e : ((Map<?, ?>) v).entrySet()) {
          if (!first) sb.append(','); first = false;
          writeString(String.valueOf(e.getKey()), sb); sb.append(':'); writeInto(e.getValue(), sb);
        }
        sb.append('}');
        return;
      }
      writeString(v.toString(), sb);
    }

    private static void writeString(String str, StringBuilder sb) {
      sb.append('"');
      for (int k = 0; k < str.length(); k++) {
        char c = str.charAt(k);
        switch (c) {
          case '"': sb.append("\\\""); break;
          case '\\': sb.append("\\\\"); break;
          case '\n': sb.append("\\n"); break;
          case '\t': sb.append("\\t"); break;
          case '\r': sb.append("\\r"); break;
          case '\b': sb.append("\\b"); break;
          case '\f': sb.append("\\f"); break;
          default:
            if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
            else sb.append(c);
        }
      }
      sb.append('"');
    }
  }
}
