package com.lanettirr.app;

import java.text.SimpleDateFormat;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

public final class LogBuffer {
    private static final int MAX_LINES = 400;
    private static final ArrayDeque<String> LINES = new ArrayDeque<>(MAX_LINES + 8);
    private static final SimpleDateFormat FMT = new SimpleDateFormat("HH:mm:ss", Locale.US);

    public static synchronized void add(String tag, String msg) {
        if (msg == null) return;
        String clean = msg.replace('\r', ' ').trim();
        if (clean.isEmpty()) return;
        String line = FMT.format(new Date()) + " [" + tag + "] " + clean;
        if (LINES.size() >= MAX_LINES) LINES.pollFirst();
        LINES.addLast(line);
    }

    public static synchronized String dump() {
        StringBuilder sb = new StringBuilder();
        for (String l : LINES) {
            sb.append(l).append('\n');
        }
        return sb.toString();
    }

    public static synchronized List<String> tail(int n) {
        if (n <= 0) return new ArrayList<>();
        List<String> all = new ArrayList<>(LINES);
        if (all.size() <= n) return all;
        return new ArrayList<>(all.subList(all.size() - n, all.size()));
    }

    public static synchronized void clear() {
        LINES.clear();
    }
}

