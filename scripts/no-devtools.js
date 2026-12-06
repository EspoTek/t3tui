// Stands in for react-devtools-core in a release bundle. Ink imports that
// package only when DEV is set, which scripts/build-payload.sh fixes to
// false, so nothing here is ever called.
const refuse = () => {
	throw new Error('React devtools are not part of a t3tui release');
};
export default {initialize: refuse, connectToDevTools: refuse};
