package app.fluxthos.canvas.shell;

import android.content.Context;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.LocaleSpan;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.Locale;

/**
 * The native screen for a first start that cannot load the page (UX §6, AC19): no page exists yet, so nothing of the web is used. Both
 * languages are always on screen (ES line, EN line under it); each line carries its own locale so a screen reader speaks it right.
 * Retry is the only focusable control and has the initial focus; the headings are announced first.
 */
final class OfflineView {
    private static final int MAX_WIDTH_DP = 960;

    private final Context context;
    private final FrameLayout root;
    private final TextView headingEs;
    private final TextView headingEn;
    private final TextView bodyEs;
    private final TextView bodyEn;
    private final TextView status;
    private final Button retry;

    OfflineView(Context context, final Runnable onRetry) {
        this.context = context;
        int text = context.getColor(R.color.offline_text);

        root = new FrameLayout(context);
        root.setBackgroundColor(context.getColor(R.color.offline_background));

        ScrollView scroll = new ScrollView(context);
        scroll.setFillViewport(true);
        root.addView(scroll, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // The column is centred in the scroll view and at most 960 dp wide; fillViewport lets it centre vertically when it is short.
        final FrameLayout frame = new FrameLayout(context);
        scroll.addView(frame, new ScrollView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        final LinearLayout column = new LinearLayout(context);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setGravity(Gravity.CENTER_HORIZONTAL);
        int pad = dp(32);
        column.setPadding(pad, pad, pad, pad);
        final FrameLayout.LayoutParams columnParams = new FrameLayout.LayoutParams(dp(MAX_WIDTH_DP), ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
        frame.addView(column, columnParams);
        root.addOnLayoutChangeListener((v, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
            int width = Math.min(right - left, dp(MAX_WIDTH_DP));
            if (columnParams.width != width) {
                columnParams.width = width;
                column.post(() -> column.setLayoutParams(columnParams));
            }
        });

        ImageView icon = new ImageView(context);
        icon.setImageResource(R.drawable.ic_wifi_off);
        icon.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        column.addView(icon, new LinearLayout.LayoutParams(dp(96), dp(96)));

        headingEs = line(column, 32, text, true, "es", dp(24));
        headingEn = line(column, 32, text, true, "en", dp(4));
        bodyEs = line(column, 24, text, false, "es", dp(20));
        bodyEn = line(column, 24, text, false, "en", dp(4));

        retry = new Button(context);
        retry.setAllCaps(false);
        retry.setTextSize(TypedValue.COMPLEX_UNIT_SP, 24);
        retry.setTypeface(Typeface.DEFAULT_BOLD);
        retry.setTextColor(context.getColor(R.color.offline_action_text));
        retry.setMinHeight(dp(72));
        retry.setMinimumHeight(dp(72));
        retry.setMinWidth(dp(240));
        retry.setMinimumWidth(dp(240));
        retry.setPadding(dp(32), 0, dp(32), 0);
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(context.getColor(R.color.offline_action));
        shape.setCornerRadius(dp(36));
        retry.setBackground(shape);
        retry.setFocusable(true);
        retry.setOnClickListener(v -> onRetry.run());
        LinearLayout.LayoutParams retryParams = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        retryParams.topMargin = dp(32);
        column.addView(retry, retryParams);

        status = line(column, 24, text, false, "es", dp(20));
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        status.setVisibility(View.GONE);
    }

    View view() {
        return root;
    }

    /** The failure screen. `afterRetry`: the teacher already tapped Retry (or the network came back) and it still did not load. */
    void show(LoadFailurePolicy.Failure failure, boolean afterRetry) {
        boolean server = failure == LoadFailurePolicy.Failure.SERVER;
        set(headingEs, server ? R.string.offline_server_heading_es : R.string.offline_heading_es, "es");
        set(headingEn, server ? R.string.offline_server_heading_en : R.string.offline_heading_en, "en");
        set(bodyEs, server ? R.string.offline_server_body_es : R.string.offline_body_es, "es");
        set(bodyEn, server ? R.string.offline_server_body_en : R.string.offline_body_en, "en");
        if (afterRetry && !server) {
            status.setText(bilingual(R.string.offline_still_es, R.string.offline_still_en));
            status.setVisibility(View.VISIBLE);
        } else {
            status.setVisibility(View.GONE);
        }
        retry.setText(bilingual(R.string.offline_retry_es, R.string.offline_retry_en));
        retry.setEnabled(true);
        retry.requestFocus();
    }

    /** After Retry: the button is disabled and says so until the load ends one way or the other. */
    void showLoading() {
        retry.setText(bilingual(R.string.offline_loading_es, R.string.offline_loading_en));
        retry.setEnabled(false);
        status.setVisibility(View.GONE);
    }

    private TextView line(LinearLayout column, int sp, int color, boolean bold, String lang, int topMargin) {
        TextView t = new TextView(context);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        t.setGravity(Gravity.CENTER);
        t.setTypeface(bold ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
        if (bold && Build.VERSION.SDK_INT >= 28) t.setAccessibilityHeading(true);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.topMargin = topMargin;
        column.addView(t, params);
        return t;
    }

    private void set(TextView view, int resource, String lang) {
        view.setText(tagged(context.getString(resource), lang));
    }

    /** "ES / EN" in one label, each half spoken in its own language. */
    private CharSequence bilingual(int es, int en) {
        String first = context.getString(es);
        String second = context.getString(en);
        SpannableString s = new SpannableString(first + " / " + second);
        s.setSpan(new LocaleSpan(Locale.forLanguageTag("es")), 0, first.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        s.setSpan(new LocaleSpan(Locale.forLanguageTag("en")), first.length() + 3, s.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return s;
    }

    private static CharSequence tagged(String text, String lang) {
        SpannableString s = new SpannableString(text);
        s.setSpan(new LocaleSpan(Locale.forLanguageTag(lang)), 0, s.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return s;
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, context.getResources().getDisplayMetrics()));
    }
}
