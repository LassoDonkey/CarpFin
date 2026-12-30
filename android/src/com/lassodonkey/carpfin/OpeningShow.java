package com.lassodonkey.carpfin;

/** An opening on the screen: drawn live (Opening) or the 4K film of it (OpeningVideo). */
interface OpeningShow {
    /** ms since the logo and name were in place, -1 before that */
    int sinceLand();

    /** the first screen is ready: fade out */
    void leave();
}
