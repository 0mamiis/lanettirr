package com.lanettirr;

import com.lagradost.cloudstream3.HomePageList;
import com.lagradost.cloudstream3.HomePageResponse;
import com.lagradost.cloudstream3.LiveSearchResponse;
import com.lagradost.cloudstream3.LiveStreamLoadResponse;
import com.lagradost.cloudstream3.LoadResponse;
import com.lagradost.cloudstream3.MainAPI;
import com.lagradost.cloudstream3.MainAPIKt;
import com.lagradost.cloudstream3.MainPageData;
import com.lagradost.cloudstream3.MainPageRequest;
import com.lagradost.cloudstream3.SearchResponse;
import com.lagradost.cloudstream3.SubtitleFile;
import com.lagradost.cloudstream3.TvType;
import com.lagradost.cloudstream3.utils.ExtractorLink;
import com.lagradost.cloudstream3.utils.ExtractorLinkType;
import com.lagradost.cloudstream3.utils.Qualities;
import kotlin.Unit;
import kotlin.coroutines.Continuation;
import kotlin.jvm.functions.Function1;
import kotlin.jvm.functions.Function2;
import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

public class LanettirrLiveTvProvider extends MainAPI {
    private final String baseUrl;
    private final String providerLang;
    private final String providerName;
    private final Set<TvType> types;

    public LanettirrLiveTvProvider(String baseUrl, String lang, String name) {
        super();
        String cleanBase = baseUrl == null ? "http://127.0.0.1:17410/saved" : baseUrl.trim();
        while (cleanBase.endsWith("/")) {
            cleanBase = cleanBase.substring(0, cleanBase.length() - 1);
        }
        this.baseUrl = cleanBase;
        this.providerLang = (lang == null || lang.trim().isEmpty()) ? "tr" : lang.trim();
        this.providerName = (name == null || name.trim().isEmpty()) ? "Lanettirr Live TV" : name.trim();
        this.types = Collections.singleton(TvType.Live);
        setName(this.providerName);
        setMainUrl(this.baseUrl);
        setLang(this.providerLang);
    }

    @Override
    public String getName() { return this.providerName; }

    @Override
    public String getMainUrl() { return this.baseUrl; }

    @Override
    public String getLang() { return this.providerLang; }

    @Override
    public boolean getHasMainPage() { return true; }

    @Override
    public boolean getHasQuickSearch() { return true; }

    @Override
    public boolean getHasChromecastSupport() { return true; }

    @Override
    public Set<TvType> getSupportedTypes() { return this.types; }

    @Override
    public List<MainPageData> getMainPage() {
        return Collections.singletonList(new MainPageData(this.providerName, "livetv_home", false));
    }

    @Override
    public Object getMainPage(int page, MainPageRequest request, Continuation<? super HomePageResponse> continuation) {
        List<HomePageList> homeLists = new ArrayList<HomePageList>();
        try {
            if (page > 1) {
                return MainAPIKt.newHomePageResponse(homeLists, Boolean.FALSE);
            }
            String body = LanettirrProvider.fetchStringSafe(this.baseUrl + "/cs3/livetv/home?page=1");
            if (body != null && !body.trim().isEmpty()) {
                JSONObject obj = new JSONObject(body);
                JSONArray arr = obj.optJSONArray("lists");
                if (arr != null) {
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject row = arr.optJSONObject(i);
                        if (row == null) continue;
                        String rowName = row.optString("name", "").trim();
                        JSONArray items = row.optJSONArray("items");
                        if (rowName.isEmpty() || items == null || items.length() == 0) continue;
                        List<SearchResponse> cards = new ArrayList<SearchResponse>();
                        for (int j = 0; j < items.length(); j++) {
                            JSONObject it = items.optJSONObject(j);
                            if (it == null) continue;
                            String id = it.optString("id", "").trim();
                            String title = it.optString("name", "").trim();
                            if (id.isEmpty() || title.isEmpty()) continue;
                            final String poster = it.optString("poster", "").trim();
                            LiveSearchResponse card = MainAPIKt.newLiveSearchResponse(
                                this, title, id, TvType.Live, false,
                                new Function1<LiveSearchResponse, Unit>() {
                                    @Override
                                    public Unit invoke(LiveSearchResponse r) {
                                        if (!poster.isEmpty()) r.setPosterUrl(poster);
                                        return Unit.INSTANCE;
                                    }
                                }
                            );
                            cards.add(card);
                        }
                        if (!cards.isEmpty()) {
                            homeLists.add(new HomePageList(rowName, cards, true));
                        }
                    }
                }
            }
        } catch (Throwable t) {
            System.err.println("[LanettirrLiveTvProvider] getMainPage error: " + t);
        }
        return MainAPIKt.newHomePageResponse(homeLists, Boolean.FALSE);
    }

    @Override
    public Object search(String query, Continuation<? super List<? extends SearchResponse>> continuation) {
        List<SearchResponse> out = new ArrayList<SearchResponse>();
        if (query == null || query.trim().isEmpty()) return out;
        try {
            String body = LanettirrProvider.fetchStringSafe(this.baseUrl + "/cs3/livetv/search?q=" + LanettirrProvider.enc(query.trim()));
            if (body != null && !body.trim().isEmpty()) {
                JSONObject obj = new JSONObject(body);
                JSONArray items = obj.optJSONArray("items");
                if (items != null) {
                    for (int i = 0; i < items.length(); i++) {
                        JSONObject it = items.optJSONObject(i);
                        if (it == null) continue;
                        String id = it.optString("id", "").trim();
                        String title = it.optString("name", "").trim();
                        if (id.isEmpty() || title.isEmpty()) continue;
                        final String poster = it.optString("poster", "").trim();
                        LiveSearchResponse card = MainAPIKt.newLiveSearchResponse(
                            this, title, id, TvType.Live, false,
                            new Function1<LiveSearchResponse, Unit>() {
                                @Override
                                public Unit invoke(LiveSearchResponse r) {
                                    if (!poster.isEmpty()) r.setPosterUrl(poster);
                                    return Unit.INSTANCE;
                                }
                            }
                        );
                        out.add(card);
                    }
                }
            }
        } catch (Throwable t) {
            System.err.println("[LanettirrLiveTvProvider] search error: " + t);
        }
        return out;
    }

    @Override
    public Object load(String url, Continuation<? super LoadResponse> continuation) {
        if (url == null || url.trim().isEmpty()) return null;
        final String chId = url.trim();
        String title = chId;
        String posterVal = "";
        String bgVal = "";
        String plotVal = "";
        List<String> tagList = new ArrayList<String>();
        try {
            String body = LanettirrProvider.fetchStringSafe(this.baseUrl + "/cs3/livetv/meta?id=" + LanettirrProvider.enc(chId));
            if (body != null && !body.trim().isEmpty()) {
                JSONObject obj = new JSONObject(body);
                JSONObject meta = obj.optJSONObject("meta");
                if (meta != null) {
                    String nm = meta.optString("name", "").trim();
                    if (!nm.isEmpty()) title = nm;
                    posterVal = meta.optString("poster", meta.optString("logo", "")).trim();
                    bgVal = meta.optString("background", posterVal).trim();
                    plotVal = meta.optString("description", "").trim();
                    JSONArray genres = meta.optJSONArray("genres");
                    if (genres != null) {
                        for (int i = 0; i < genres.length(); i++) {
                            String g = genres.optString(i, "").trim();
                            if (!g.isEmpty()) tagList.add(g);
                        }
                    }
                }
            }
        } catch (Throwable t) {
            System.err.println("[LanettirrLiveTvProvider] load error: " + t);
        }
        final String fPoster = posterVal;
        final String fBg = bgVal;
        final String fPlot = plotVal;
        final List<String> fTags = tagList;
        return MainAPIKt.newLiveStreamLoadResponse(
            this,
            title,
            chId,
            chId,
            new Function2<LiveStreamLoadResponse, Continuation<? super Unit>, Object>() {
                @Override
                public Object invoke(LiveStreamLoadResponse r, Continuation<? super Unit> c) {
                    if (!fPoster.isEmpty()) r.setPosterUrl(fPoster);
                    if (!fBg.isEmpty()) r.setBackgroundPosterUrl(fBg);
                    if (!fPlot.isEmpty()) r.setPlot(fPlot);
                    if (!fTags.isEmpty()) r.setTags(fTags);
                    return Unit.INSTANCE;
                }
            },
            (Continuation) continuation
        );
    }

    @Override
    public Object loadLinks(
        String data,
        boolean isCasting,
        Function1<? super SubtitleFile, Unit> subtitleCallback,
        Function1<? super ExtractorLink, Unit> callback,
        Continuation<? super Boolean> continuation
    ) {
        if (data == null || data.trim().isEmpty() || callback == null) return Boolean.FALSE;
        try {
            String body = LanettirrProvider.fetchStringSafe(this.baseUrl + "/cs3/livetv/streams?id=" + LanettirrProvider.enc(data.trim()));
            if (body == null || body.trim().isEmpty()) return Boolean.FALSE;
            JSONObject resp = new JSONObject(body);
            JSONArray streams = resp.optJSONArray("streams");
            if (streams == null || streams.length() == 0) return Boolean.FALSE;
            int emitted = 0;
            for (int i = 0; i < streams.length(); i++) {
                JSONObject st = streams.optJSONObject(i);
                if (st == null) continue;
                String streamUrl = st.optString("url", "").trim();
                if (streamUrl.isEmpty()) continue;
                String src = st.optString("source", this.providerName).trim();
                if (src.isEmpty()) src = this.providerName;
                String nm = st.optString("name", src).trim();
                if (nm.isEmpty()) nm = src;
                String ref = st.optString("referer", "");
                if (ref == null) ref = "";
                int qual = st.optInt("quality", 0);
                if (qual <= 0) qual = Qualities.Unknown.getValue();
                String typeStr = st.optString("type", "M3U8").trim().toUpperCase(Locale.ROOT);
                ExtractorLinkType linkType = ExtractorLinkType.M3U8;
                if ("VIDEO".equals(typeStr)) {
                    linkType = ExtractorLinkType.VIDEO;
                } else if ("DASH".equals(typeStr)) {
                    linkType = ExtractorLinkType.DASH;
                }
                Map<String, String> hdrs = new HashMap<String, String>();
                JSONObject hObj = st.optJSONObject("headers");
                if (hObj != null) {
                    Iterator<String> it = hObj.keys();
                    while (it.hasNext()) {
                        String k = it.next();
                        if (k == null || hObj.isNull(k)) continue;
                        String v = hObj.optString(k, null);
                        if (v != null && !v.isEmpty()) hdrs.put(k, v);
                    }
                }
                ExtractorLink link = new ExtractorLink(src, nm, streamUrl, ref, qual, linkType, hdrs, null);
                callback.invoke(link);
                emitted++;
            }
            return Boolean.valueOf(emitted > 0);
        } catch (Throwable t) {
            System.err.println("[LanettirrLiveTvProvider] loadLinks error: " + t);
            return Boolean.FALSE;
        }
    }
}
