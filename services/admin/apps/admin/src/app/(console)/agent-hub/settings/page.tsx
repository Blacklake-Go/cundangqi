import Screen from '../../../../Screen'
export default function Page(props: { params: Promise<Record<string,string>> }) {
 return <Screen id="ADMIN-AG-011" params={props.params}/>
}
