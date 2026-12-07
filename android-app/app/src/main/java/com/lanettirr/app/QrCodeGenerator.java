package com.lanettirr.app;

import android.graphics.Bitmap;
import android.graphics.Color;
import java.nio.charset.StandardCharsets;

/**
 * Self-contained QR Code generator (Byte mode, ECC Level L, Versions 1..6).
 * Encodes up to 134 UTF-8 bytes with zero external dependencies.
 */
public final class QrCodeGenerator {
    // Version 1..6 Level L parameters: {size, totalDataCodewords, eccPerBlock, numBlocks}
    private static final int[][] VER_PARAMS = {
        null,
        {21,  19,  7, 1}, // V1: max 17 bytes
        {25,  34, 10, 1}, // V2: max 32 bytes
        {29,  55, 15, 1}, // V3: max 53 bytes
        {33,  80, 20, 1}, // V4: max 78 bytes
        {37, 108, 26, 1}, // V5: max 106 bytes
        {41, 136, 18, 2}, // V6: max 134 bytes (2 blocks of 68 data + 18 ecc)
    };

    private static final int[][] ALIGN_POS = {
        null,
        {},
        {6, 18},
        {6, 22},
        {6, 26},
        {6, 30},
        {6, 34},
    };

    private static final int[] GF_EXP = new int[512];
    private static final int[] GF_LOG = new int[256];

    static {
        int x = 1;
        for (int i = 0; i < 255; i++) {
            GF_EXP[i] = x;
            GF_LOG[x] = i;
            x <<= 1;
            if ((x & 0x100) != 0) x ^= 0x11D;
        }
        for (int i = 255; i < 512; i++) {
            GF_EXP[i] = GF_EXP[i - 255];
        }
    }

    private QrCodeGenerator() {}

    public static Bitmap generateBitmap(String text, int pixelSize, int fgColor, int bgColor) {
        boolean[][] matrix = encodeMatrix(text);
        if (matrix == null) return null;
        int n = matrix.length;
        int quiet = 4;
        int totalModules = n + quiet * 2;
        int scale = Math.max(2, pixelSize / totalModules);
        int imgSize = totalModules * scale;
        int[] pixels = new int[imgSize * imgSize];
        for (int i = 0; i < pixels.length; i++) pixels[i] = bgColor;
        for (int y = 0; y < n; y++) {
            for (int x = 0; x < n; x++) {
                if (!matrix[y][x]) continue;
                int py0 = (y + quiet) * scale;
                int px0 = (x + quiet) * scale;
                for (int dy = 0; dy < scale; dy++) {
                    int rowOff = (py0 + dy) * imgSize + px0;
                    for (int dx = 0; dx < scale; dx++) {
                        pixels[rowOff + dx] = fgColor;
                    }
                }
            }
        }
        Bitmap bmp = Bitmap.createBitmap(imgSize, imgSize, Bitmap.Config.ARGB_8888);
        bmp.setPixels(pixels, 0, imgSize, 0, 0, imgSize, imgSize);
        return bmp;
    }

    public static Bitmap generateBitmap(String text, int pixelSize) {
        return generateBitmap(text, pixelSize, Color.BLACK, Color.WHITE);
    }

    public static boolean[][] encodeMatrix(String text) {
        if (text == null || text.isEmpty()) return null;
        byte[] raw = text.getBytes(StandardCharsets.UTF_8);
        int version = -1;
        for (int v = 1; v < VER_PARAMS.length; v++) {
            int capBits = VER_PARAMS[v][1] * 8;
            int needBits = 4 + 8 + raw.length * 8;
            if (needBits <= capBits) {
                version = v;
                break;
            }
        }
        if (version < 0) return null;

        int size = VER_PARAMS[version][0];
        int dataCodewords = VER_PARAMS[version][1];
        int eccPerBlock = VER_PARAMS[version][2];
        int numBlocks = VER_PARAMS[version][3];

        // 1. Build bit stream: Byte mode (0100) + 8-bit length + data + terminator + pad
        int[] data = new int[dataCodewords];
        int bitPos = 0;
        bitPos = appendBits(data, bitPos, 0x4, 4);
        bitPos = appendBits(data, bitPos, raw.length, 8);
        for (byte b : raw) {
            bitPos = appendBits(data, bitPos, b & 0xFF, 8);
        }
        int totalBits = dataCodewords * 8;
        int term = Math.min(4, totalBits - bitPos);
        bitPos = appendBits(data, bitPos, 0, term);
        if ((bitPos & 7) != 0) bitPos += 8 - (bitPos & 7);
        int byteIdx = bitPos / 8;
        int padIdx = 0;
        while (byteIdx < dataCodewords) {
            data[byteIdx++] = (padIdx++ % 2 == 0) ? 0xEC : 0x11;
        }

        // 2. Reed-Solomon ECC & interleaving
        int blockDataLen = dataCodewords / numBlocks;
        int[][] dataBlocks = new int[numBlocks][blockDataLen];
        int[][] eccBlocks = new int[numBlocks][eccPerBlock];
        int[] gen = rsGeneratorPoly(eccPerBlock);
        for (int b = 0; b < numBlocks; b++) {
            System.arraycopy(data, b * blockDataLen, dataBlocks[b], 0, blockDataLen);
            eccBlocks[b] = rsComputeEcc(dataBlocks[b], eccPerBlock, gen);
        }

        int[] finalCodewords = new int[dataCodewords + eccPerBlock * numBlocks];
        int outIdx = 0;
        for (int i = 0; i < blockDataLen; i++) {
            for (int b = 0; b < numBlocks; b++) {
                finalCodewords[outIdx++] = dataBlocks[b][i];
            }
        }
        for (int i = 0; i < eccPerBlock; i++) {
            for (int b = 0; b < numBlocks; b++) {
                finalCodewords[outIdx++] = eccBlocks[b][i];
            }
        }

        // 3. Place function patterns
        boolean[][] modules = new boolean[size][size];
        boolean[][] isFunc = new boolean[size][size];
        drawFinder(modules, isFunc, 0, 0);
        drawFinder(modules, isFunc, size - 7, 0);
        drawFinder(modules, isFunc, 0, size - 7);
        drawTiming(modules, isFunc, size);
        int[] aligns = ALIGN_POS[version];
        for (int ay : aligns) {
            for (int ax : aligns) {
                if (isFunc[ay][ax]) continue;
                drawAlignment(modules, isFunc, ax, ay);
            }
        }
        // Dark module
        modules[4 * version + 9][8] = true;
        isFunc[4 * version + 9][8] = true;
        // Reserve format info areas
        reserveFormatArea(isFunc, size);

        // 4. Place data bits in zigzag columns
        int totalFinalBits = finalCodewords.length * 8;
        int curBit = 0;
        boolean upward = true;
        for (int right = size - 1; right >= 1; right -= 2) {
            if (right == 6) right = 5;
            for (int step = 0; step < size; step++) {
                int y = upward ? (size - 1 - step) : step;
                for (int dx = 0; dx < 2; dx++) {
                    int x = right - dx;
                    if (isFunc[y][x]) continue;
                    boolean bit = false;
                    if (curBit < totalFinalBits) {
                        bit = ((finalCodewords[curBit >>> 3] >>> (7 - (curBit & 7))) & 1) != 0;
                        curBit++;
                    }
                    modules[y][x] = bit;
                }
            }
            upward = !upward;
        }

        // 5. Choose best mask (0..7)
        int bestMask = 0;
        int bestPenalty = Integer.MAX_VALUE;
        boolean[][] bestMatrix = null;
        for (int mask = 0; mask < 8; mask++) {
            boolean[][] cand = applyMask(modules, isFunc, size, mask);
            drawFormatBits(cand, size, 1, mask); // Level L = 01
            int pen = computePenalty(cand, size);
            if (pen < bestPenalty) {
                bestPenalty = pen;
                bestMask = mask;
                bestMatrix = cand;
            }
        }
        return bestMatrix;
    }

    private static int appendBits(int[] buf, int bitPos, int value, int count) {
        for (int i = count - 1; i >= 0; i--) {
            if (((value >>> i) & 1) != 0) {
                buf[bitPos >>> 3] |= (1 << (7 - (bitPos & 7)));
            }
            bitPos++;
        }
        return bitPos;
    }

    private static int gfMul(int a, int b) {
        if (a == 0 || b == 0) return 0;
        return GF_EXP[GF_LOG[a] + GF_LOG[b]];
    }

    private static int[] rsGeneratorPoly(int degree) {
        int[] poly = new int[]{1};
        for (int i = 0; i < degree; i++) {
            int[] next = new int[poly.length + 1];
            int factor = GF_EXP[i];
            for (int j = 0; j < poly.length; j++) {
                next[j] ^= poly[j];
                next[j + 1] ^= gfMul(poly[j], factor);
            }
            poly = next;
        }
        return poly;
    }

    private static int[] rsComputeEcc(int[] data, int eccLen, int[] gen) {
        int[] rem = new int[eccLen];
        for (int d : data) {
            int factor = d ^ rem[0];
            System.arraycopy(rem, 1, rem, 0, eccLen - 1);
            rem[eccLen - 1] = 0;
            if (factor != 0) {
                for (int j = 0; j < eccLen; j++) {
                    rem[j] ^= gfMul(gen[j + 1], factor);
                }
            }
        }
        return rem;
    }

    private static void drawFinder(boolean[][] m, boolean[][] f, int x0, int y0) {
        int size = m.length;
        for (int dy = -1; dy <= 7; dy++) {
            for (int dx = -1; dx <= 7; dx++) {
                int x = x0 + dx, y = y0 + dy;
                if (x < 0 || y < 0 || x >= size || y >= size) continue;
                boolean dark = (dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6)
                    && (dx == 0 || dx == 6 || dy == 0 || dy == 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4));
                m[y][x] = dark;
                f[y][x] = true;
            }
        }
    }

    private static void drawTiming(boolean[][] m, boolean[][] f, int size) {
        for (int i = 8; i < size - 8; i++) {
            boolean dark = (i % 2 == 0);
            m[6][i] = dark;
            f[6][i] = true;
            m[i][6] = dark;
            f[i][6] = true;
        }
    }

    private static void drawAlignment(boolean[][] m, boolean[][] f, int cx, int cy) {
        for (int dy = -2; dy <= 2; dy++) {
            for (int dx = -2; dx <= 2; dx++) {
                int dist = Math.max(Math.abs(dx), Math.abs(dy));
                m[cy + dy][cx + dx] = (dist != 1);
                f[cy + dy][cx + dx] = true;
            }
        }
    }

    private static void reserveFormatArea(boolean[][] f, int size) {
        for (int i = 0; i <= 8; i++) {
            if (i != 6) {
                f[8][i] = true;
                f[i][8] = true;
            }
        }
        for (int i = 0; i < 8; i++) {
            f[8][size - 1 - i] = true;
            f[size - 1 - i][8] = true;
        }
    }

    private static boolean[][] applyMask(boolean[][] src, boolean[][] f, int size, int mask) {
        boolean[][] out = new boolean[size][size];
        for (int y = 0; y < size; y++) {
            for (int x = 0; x < size; x++) {
                boolean v = src[y][x];
                if (!f[y][x]) {
                    boolean inv;
                    switch (mask) {
                        case 0: inv = ((y + x) % 2) == 0; break;
                        case 1: inv = (y % 2) == 0; break;
                        case 2: inv = (x % 3) == 0; break;
                        case 3: inv = ((y + x) % 3) == 0; break;
                        case 4: inv = (((y / 2) + (x / 3)) % 2) == 0; break;
                        case 5: inv = ((y * x) % 2 + (y * x) % 3) == 0; break;
                        case 6: inv = ((((y * x) % 2) + ((y * x) % 3)) % 2) == 0; break;
                        default: inv = ((((y + x) % 2) + ((y * x) % 3)) % 2) == 0; break;
                    }
                    if (inv) v = !v;
                }
                out[y][x] = v;
            }
        }
        return out;
    }

    private static void drawFormatBits(boolean[][] m, int size, int eccBits, int mask) {
        int data = (eccBits << 3) | mask;
        int rem = data;
        for (int i = 0; i < 10; i++) {
            rem = (rem << 1) ^ (((rem >>> 9) & 1) * 0x537);
        }
        int bits = ((data << 10) | rem) ^ 0x5412;
        // First copy around top-left finder
        for (int i = 0; i <= 5; i++) m[i][8] = ((bits >>> i) & 1) != 0;
        m[7][8] = ((bits >>> 6) & 1) != 0;
        m[8][8] = ((bits >>> 7) & 1) != 0;
        m[8][7] = ((bits >>> 8) & 1) != 0;
        for (int i = 9; i < 15; i++) m[8][14 - i] = ((bits >>> i) & 1) != 0;
        // Second copy
        for (int i = 0; i < 8; i++) m[8][size - 1 - i] = ((bits >>> i) & 1) != 0;
        for (int i = 8; i < 15; i++) m[size - 15 + i][8] = ((bits >>> i) & 1) != 0;
    }

    private static int computePenalty(boolean[][] m, int size) {
        int penalty = 0;
        // Rule 1: runs of 5+ same color
        for (int y = 0; y < size; y++) {
            int run = 1;
            for (int x = 1; x < size; x++) {
                if (m[y][x] == m[y][x - 1]) {
                    run++;
                    if (run == 5) penalty += 3;
                    else if (run > 5) penalty++;
                } else run = 1;
            }
        }
        for (int x = 0; x < size; x++) {
            int run = 1;
            for (int y = 1; y < size; y++) {
                if (m[y][x] == m[y - 1][x]) {
                    run++;
                    if (run == 5) penalty += 3;
                    else if (run > 5) penalty++;
                } else run = 1;
            }
        }
        // Rule 2: 2x2 blocks
        for (int y = 0; y < size - 1; y++) {
            for (int x = 0; x < size - 1; x++) {
                boolean c = m[y][x];
                if (c == m[y][x + 1] && c == m[y + 1][x] && c == m[y + 1][x + 1]) penalty += 3;
            }
        }
        // Rule 3: finder-like patterns (10111010000 or 00001011101)
        for (int y = 0; y < size; y++) {
            for (int x = 0; x <= size - 11; x++) {
                if (matchesFinderLikeRow(m, y, x)) penalty += 40;
            }
        }
        for (int x = 0; x < size; x++) {
            for (int y = 0; y <= size - 11; y++) {
                if (matchesFinderLikeCol(m, x, y)) penalty += 40;
            }
        }
        // Rule 4: dark/light balance
        int dark = 0;
        for (int y = 0; y < size; y++) {
            for (int x = 0; x < size; x++) {
                if (m[y][x]) dark++;
            }
        }
        int total = size * size;
        int k = Math.abs(dark * 20 - total * 10) / total;
        penalty += k * 10;
        return penalty;
    }

    private static boolean matchesFinderLikeRow(boolean[][] m, int y, int x) {
        boolean a = m[y][x] && !m[y][x+1] && m[y][x+2] && m[y][x+3] && m[y][x+4] && !m[y][x+5] && m[y][x+6]
            && !m[y][x+7] && !m[y][x+8] && !m[y][x+9] && !m[y][x+10];
        if (a) return true;
        return !m[y][x] && !m[y][x+1] && !m[y][x+2] && !m[y][x+3]
            && m[y][x+4] && !m[y][x+5] && m[y][x+6] && m[y][x+7] && m[y][x+8] && !m[y][x+9] && m[y][x+10];
    }

    private static boolean matchesFinderLikeCol(boolean[][] m, int x, int y) {
        boolean a = m[y][x] && !m[y+1][x] && m[y+2][x] && m[y+3][x] && m[y+4][x] && !m[y+5][x] && m[y+6][x]
            && !m[y+7][x] && !m[y+8][x] && !m[y+9][x] && !m[y+10][x];
        if (a) return true;
        return !m[y][x] && !m[y+1][x] && !m[y+2][x] && !m[y+3][x]
            && m[y+4][x] && !m[y+5][x] && m[y+6][x] && m[y+7][x] && m[y+8][x] && !m[y+9][x] && m[y+10][x];
    }
}

