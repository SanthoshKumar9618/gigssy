import { configure } from "@testing-library/react";

// The default is 1 second. The first page of a test file also loads its code in that time, and on
// a busy computer it took longer, so a good page failed its test (22 Dec 2026).
configure({ asyncUtilTimeout: 5_000 });
