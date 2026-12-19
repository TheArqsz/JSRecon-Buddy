// Sink shapes. Never called, so the page stays inert.
function sinkShapes(el, userInput) {
    el["innerHTML"] = userInput;
    el['outerHTML'] = userInput;
    el [ "src" ] += userInput;
    el['href'] = userInput;
    el.innerHTML = userInput;
    el["innerHTML"] += userInput;

    window.location = userInput;
    document.location = userInput;
    window["location"] = userInput;
    location = userInput;
    location += userInput;

    const first = new Function(userInput);
    const second = new Function ('a', userInput);
}

// Negatives: nothing here may be reported.
function sinkNegatives(el, userInput, x) {
    if (location == userInput) {}
    if (location === userInput) {}
    const where = geolocation = userInput;
    const here = x.location;
    const fn = Function(userInput);
    const lower = new function (userInput) {};
    if (el.innerHTML == userInput) {}
}

function sinkDeclarations(x) {
    const location = useLocation();
}
function sinkLetDeclarations(x) {
    let location = x;
}
function sinkVarDeclarations(x) {
    var location = x;
}
