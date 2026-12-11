package android.util;

import java.io.UnsupportedEncodingException;

/** JVM replacement for android.util.Base64 (the android.jar stub throws). */
public class Base64 {
  public static final int DEFAULT = 0;
  public static final int NO_PADDING = 1;
  public static final int NO_WRAP = 2;
  public static final int CRLF = 4;
  public static final int URL_SAFE = 8;
  public static final int NO_CLOSE = 16;

  private Base64() {}

  public static byte[] decode(String str, int flags) {
    return decode(str.getBytes(java.nio.charset.StandardCharsets.ISO_8859_1), flags);
  }

  public static byte[] decode(byte[] input, int flags) {
    return decode(input, 0, input.length, flags);
  }

  public static byte[] decode(byte[] input, int offset, int len, int flags) {
    StringBuilder sb = new StringBuilder(len);
    for (int i = offset; i < offset + len; i++) {
      char c = (char) (input[i] & 0xff);
      if (c == ' ' || c == '\n' || c == '\r' || c == '\t') continue;
      if (c == '-') c = '+';
      else if (c == '_') c = '/';
      sb.append(c);
    }
    String s = sb.toString();
    int end = s.length();
    while (end > 0 && s.charAt(end - 1) == '=') end--;
    s = s.substring(0, end);
    try {
      return java.util.Base64.getDecoder().decode(s);
    } catch (IllegalArgumentException e) {
      throw new IllegalArgumentException("bad base-64");
    }
  }

  public static String encodeToString(byte[] input, int flags) {
    return new String(encode(input, flags), java.nio.charset.StandardCharsets.ISO_8859_1);
  }

  public static String encodeToString(byte[] input, int offset, int len, int flags) {
    return new String(encode(input, offset, len, flags), java.nio.charset.StandardCharsets.ISO_8859_1);
  }

  public static byte[] encode(byte[] input, int flags) {
    return encode(input, 0, input.length, flags);
  }

  public static byte[] encode(byte[] input, int offset, int len, int flags) {
    byte[] part = java.util.Arrays.copyOfRange(input, offset, offset + len);
    java.util.Base64.Encoder enc = (flags & URL_SAFE) != 0 ? java.util.Base64.getUrlEncoder() : java.util.Base64.getEncoder();
    if ((flags & NO_PADDING) != 0) enc = enc.withoutPadding();
    String s = enc.encodeToString(part);
    if ((flags & NO_WRAP) == 0 && s.length() > 76) {
      String nl = (flags & CRLF) != 0 ? "\r\n" : "\n";
      StringBuilder sb = new StringBuilder();
      for (int i = 0; i < s.length(); i += 76) sb.append(s, i, Math.min(s.length(), i + 76)).append(nl);
      s = sb.toString();
    } else if ((flags & NO_WRAP) == 0 && s.length() > 0) {
      s = s + ((flags & CRLF) != 0 ? "\r\n" : "\n");
    }
    return s.getBytes(java.nio.charset.StandardCharsets.ISO_8859_1);
  }
}
