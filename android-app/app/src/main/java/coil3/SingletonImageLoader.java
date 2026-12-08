package coil3;

import android.content.Context;

public final class SingletonImageLoader {
    private SingletonImageLoader() {}

    public interface Factory {
        ImageLoader newImageLoader(Context context);
    }
}
