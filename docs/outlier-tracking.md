# Outlier to tracking sequence
Daily video-first: engagement=likes+comments; outlier >=3x account median (configurable), niche median/multiplier also stored; strong >=1.5x account median, repeatStrongCount per account.
Promotion: weekly at >=1 outlier or >=2 strong; monthly at >=3 outliers or >=5 strong; never demotes.
Eyes: eyes_extractions hookFirst3s/pacing/captions/payoff/editingMechanics, Gemini generateContent gated on GEMINI_API_KEY, gated rows store no guessed extraction.
Rollups: profile_pattern_rollups weekly/monthly from stored metrics. Testing layer only, no rule activation.
